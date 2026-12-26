import type { Locator } from './locator.js';
import type { LocatorReport, Tally, Trial } from './shakedown.js';

export interface Recommendation {
  primary: LocatorReport;
  fallbacks: LocatorReport[];
  /** Result of trying primary, then each fallback, and using the first that matches exactly one element. */
  chain: Tally;
}

const MAX_FALLBACKS = 2;
/** A locator that picks a wrong element more often than this is never recommended, however often it survives. */
const MAX_WRONG_RATE = 0.05;
const isSafe = (report: LocatorReport) => report.wrong <= report.trials * MAX_WRONG_RATE;
const KIND_ORDER = ['role', 'label', 'testid', 'text', 'css', 'xpath'];

/** Used only to break ties: what a user can see comes before page structure. */
function kindRank(locator: Locator): number {
  const last = locator.steps.filter((s) => s.kind !== 'filter' && s.kind !== 'nth').at(-1);
  return last ? KIND_ORDER.indexOf(last.kind) : KIND_ORDER.length;
}

function compare(a: LocatorReport, b: LocatorReport): number {
  return b.score - a.score || a.wrong - b.wrong || kindRank(a.locator) - kindRank(b.locator) || a.text.length - b.text.length;
}

function runChain(chain: LocatorReport[], trials: Trial[]): Tally {
  const tally: Tally = { survived: 0, missing: 0, wrong: 0, ambiguous: 0, trials: trials.length };
  for (const trial of trials) {
    const hits = chain.map((locator) => trial.hits[locator.id]);
    const decided = hits.find((hit) => hit?.matches === 1);
    if (decided) tally[decided.outcome]++;
    else if (hits.some((hit) => hit?.outcome === 'ambiguous')) tally.ambiguous++;
    else tally.missing++;
  }
  return tally;
}

/** Sorts the locators in place, best first, and picks a primary with fallbacks. */
export function recommend(tested: LocatorReport[], trials: Trial[]): Recommendation | null {
  tested.sort(compare);
  const primary = tested.find(isSafe);
  if (!primary || primary.score === 0) return null;
  const chain = [primary];
  let result = runChain(chain, trials);
  // A fallback is worth adding only when it rescues more trials than it breaks.
  while (chain.length <= MAX_FALLBACKS) {
    let best: { report: LocatorReport; result: Tally; gain: number } | null = null;
    for (const report of tested) {
      if (chain.includes(report) || !isSafe(report)) continue;
      const next = runChain([...chain, report], trials);
      const gain = next.survived - next.wrong - (result.survived - result.wrong);
      if (gain > (best?.gain ?? 0)) best = { report, result: next, gain };
    }
    if (!best) break;
    chain.push(best.report);
    result = best.result;
  }
  return { primary, fallbacks: chain.slice(1), chain: result };
}
