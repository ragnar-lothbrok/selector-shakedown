import { describeElement, elementAt, pathTo, tagOf } from './dom.js';
import { generateCandidates } from './generate.js';
import { formatLocator, parseLocator, type Locator } from './locator.js';
import { MUTATIONS, combineMutations, type Mutation } from './mutations.js';
import { recommend, type Recommendation } from './recommend.js';
import { Resolver } from './resolve.js';
import { createRng } from './rng.js';
import { cloneAcross, containsAcross, frameOf, isShadowRoot } from './tree.js';

/**
 * survived   exactly one match, and it is the target
 * missing    no match: the test fails and says so
 * wrong      exactly one match, but a different element: the test may carry on
 * ambiguous  several matches: Playwright stops, querySelector takes the first
 */
export type Outcome = 'survived' | 'missing' | 'wrong' | 'ambiguous';

export interface Hit {
  outcome: Outcome;
  matches: number;
  /** The first match, when it is not the target. */
  found?: string;
}

export interface Trial {
  mutation: string;
  /** Pass this seed to replayTrial to rebuild the same page. */
  seed: string;
  change: string;
  /** Outcome per tested locator, keyed by LocatorReport.id. */
  hits: Record<string, Hit>;
}

export interface Tally {
  survived: number;
  missing: number;
  wrong: number;
  ambiguous: number;
  trials: number;
}

export interface LocatorReport extends Tally {
  id: string;
  locator: Locator;
  text: string;
  source: 'generated' | 'custom';
  /** Result on the unchanged page. Only locators that find the target alone are tested. */
  baseline: Hit | { outcome: 'invalid'; matches: 0; error: string };
  /** Ambiguous trials where the first match was not the target. */
  ambiguousFirstWrong: number;
  /** (survived - wrong) / trials, never below 0. */
  score: number;
  byMutation: Record<string, Tally>;
}

export interface Report {
  seed: string;
  runs: number;
  target: string;
  /** How many iframes the target is inside. */
  targetFrames: number;
  /** Whether the target, or an iframe around it, is in a shadow root. */
  targetInShadow: boolean;
  mutations: Array<{ id: string; label: string; description: string; trials: number; skipped: number }>;
  /** Tested locators, best first. */
  tested: LocatorReport[];
  /** Locators that did not find the target alone on the original page. */
  rejected: LocatorReport[];
  recommendation: Recommendation | null;
  trials: Trial[];
}

export interface ShakedownOptions {
  /** Text seed. The same page, target, seed and runs give the same report. */
  seed?: string;
  /** Trials per mutation type. */
  runs?: number;
  /** Extra locators to test, as text. */
  locators?: string[];
  /** Set to false to test only the locators you pass in. */
  generate?: boolean;
  /** Mutation ids to use. Default: all, including extraMutations. */
  mutations?: string[];
  /** Changes of your own, tested next to the built-in ones. parseRules makes them from data. */
  extraMutations?: readonly Mutation[];
  testIdAttribute?: string;
}

export const DEFAULT_RUNS = 20;
/** The most runs the command line tool and the web page accept. */
export const MAX_RUNS = 1000;
export const DEFAULT_SEED = 'shakedown';

const emptyTally = (): Tally => ({ survived: 0, missing: 0, wrong: 0, ambiguous: 0, trials: 0 });

export function check(resolver: Resolver, locator: Locator, target: Element): Hit {
  const { found, frames } = resolver.resolve(locator);
  // Playwright refuses to choose between iframes, whatever is inside them.
  if (frames > 1) return { outcome: 'ambiguous', matches: frames, found: `${frames} iframes` };
  const first = found[0];
  if (!first) return { outcome: 'missing', matches: 0 };
  const note = first === target ? {} : { found: describeElement(first) };
  if (found.length > 1) return { outcome: 'ambiguous', matches: found.length, ...note };
  return { outcome: first === target ? 'survived' : 'wrong', matches: 1, ...note };
}

interface Copy {
  doc: Document;
  target: Element;
}

/**
 * Copies the page and finds the target in the copy by position, before any
 * change is made. From then on it is held as an object reference, so nothing
 * is added to the page that a locator could see.
 */
function copyPage(doc: Document, path: readonly number[]): Copy {
  const copy = cloneAcross(doc);
  const target = elementAt(copy, path);
  if (!target) throw new Error('The target could not be found in a copy of the page');
  return { doc: copy, target };
}

function selectMutations(ids: string[] | undefined, extra: readonly Mutation[] = []): readonly Mutation[] {
  const builtIn = extra.length ? MUTATIONS.map((m) => (m.id === 'combined' ? combineMutations(extra) : m)) : MUTATIONS;
  const known = [...builtIn, ...extra];
  const double = known.find((m, i) => known.findIndex((other) => other.id === m.id) !== i);
  if (double) throw new Error(`Two mutations share the id "${double.id}"`);
  if (!ids) return known;
  return ids.map((id) => {
    const mutation = known.find((m) => m.id === id);
    if (!mutation) throw new Error(`Unknown mutation "${id}". Known: ${known.map((m) => m.id).join(', ')}`);
    return mutation;
  });
}

/** Rebuilds the changed page from one trial. Pass the same extraMutations as the run had. */
export function replayTrial(
  doc: Document, target: Element, trial: Pick<Trial, 'mutation' | 'seed'>, extraMutations: readonly Mutation[] = [],
): Copy & { change: string | null } {
  const copy = copyPage(doc, pathTo(target));
  const [mutation] = selectMutations([trial.mutation], extraMutations);
  const change = (mutation as Mutation).apply({ ...copy, rng: createRng(trial.seed) });
  return { ...copy, change };
}

/** Yields progress from 0 to 1 and returns the report. */
export function* shakedownSteps(doc: Document, target: Element, options: ShakedownOptions = {}): Generator<number, Report> {
  if (!containsAcross(doc, target)) throw new Error('The target is not in this document');
  if (['html', 'body', 'head'].includes(tagOf(target))) throw new Error('Pick an element inside the page body');
  const seed = options.seed ?? DEFAULT_SEED;
  const runs = options.runs ?? DEFAULT_RUNS;
  if (!Number.isInteger(runs) || runs < 1) throw new Error('runs must be a whole number of 1 or more');
  const resolverOptions = options.testIdAttribute ? { testIdAttribute: options.testIdAttribute } : {};
  const extra = options.extraMutations ?? [];
  const mutations = selectMutations(options.mutations, extra);

  const resolver = new Resolver(doc, resolverOptions);
  const reports = baselineReports(resolver, target, options);
  const tested = reports.filter((r) => r.baseline.outcome === 'survived');
  const rejected = reports.filter((r) => r.baseline.outcome !== 'survived');

  const trials: Trial[] = [];
  const summary: Report['mutations'] = [];
  for (const [m, mutation] of mutations.entries()) {
    let skipped = 0;
    for (let run = 0; run < runs; run++) {
      const trialSeed = `${seed}:${mutation.id}:${run}`;
      const copy = replayTrial(doc, target, { mutation: mutation.id, seed: trialSeed }, extra);
      if (copy.change === null) {
        skipped++;
      } else {
        const changed = new Resolver(copy.doc, resolverOptions);
        const hits: Record<string, Hit> = {};
        for (const report of tested) {
          const hit = check(changed, report.locator, copy.target);
          hits[report.id] = hit;
          const row = (report.byMutation[mutation.id] ??= emptyTally());
          for (const tally of [report, row]) {
            tally[hit.outcome]++;
            tally.trials++;
          }
          if (hit.outcome === 'ambiguous' && hit.found) report.ambiguousFirstWrong++;
        }
        trials.push({ mutation: mutation.id, seed: trialSeed, change: copy.change, hits });
      }
      yield (m * runs + run + 1) / (mutations.length * runs);
    }
    const { id, label, description } = mutation;
    summary.push({ id, label, description, trials: runs - skipped, skipped });
  }

  for (const report of tested) {
    report.score = report.trials ? Math.max(0, (report.survived - report.wrong) / report.trials) : 0;
  }
  const recommendation = recommend(tested, trials);
  let targetFrames = -1;
  let targetInShadow = false;
  for (let at: Element | null = target; at; at = frameOf(at.ownerDocument)) {
    targetFrames++;
    targetInShadow ||= isShadowRoot(at.getRootNode());
  }
  return { seed, runs, target: describeElement(target), targetFrames, targetInShadow, mutations: summary, tested, rejected, recommendation, trials };
}

function baselineReports(resolver: Resolver, target: Element, options: ShakedownOptions): LocatorReport[] {
  const reports = new Map<string, LocatorReport>();
  const add = (text: string, source: LocatorReport['source'], read: () => Locator) => {
    let locator: Locator = { steps: [] };
    let baseline: LocatorReport['baseline'];
    try {
      locator = read();
      text = formatLocator(locator);
      baseline = check(resolver, locator, target);
    } catch (error) {
      baseline = { outcome: 'invalid', matches: 0, error: error instanceof Error ? error.message : String(error) };
    }
    if (reports.has(text)) return;
    reports.set(text, {
      id: `L${reports.size + 1}`, locator, text, source, baseline, ...emptyTally(), ambiguousFirstWrong: 0, score: 0, byMutation: {},
    });
  };
  for (const text of options.locators ?? []) add(text, 'custom', () => parseLocator(text));
  if (options.generate !== false) {
    for (const locator of generateCandidates(resolver, target)) add(formatLocator(locator), 'generated', () => locator);
  }
  return [...reports.values()];
}

export function shakedown(doc: Document, target: Element, options: ShakedownOptions = {}): Report {
  const steps = shakedownSteps(doc, target, options);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}
