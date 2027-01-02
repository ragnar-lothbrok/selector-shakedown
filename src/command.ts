import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { JSDOM } from 'jsdom';
import {
  DEFAULT_RUNS, DEFAULT_SEED, MAX_RUNS, MUTATIONS, Resolver, RuleError, exportSnippets, openPage, parseLocator, parseRules, shakedown,
  type LocatorReport, type Mutation, type Report, type Snippets,
} from './engine/index.js';

const HELP = `selector-shakedown: see which locators survive page changes

Usage
  selector-shakedown <page.html> --target <locator> [options]
  selector-shakedown <page.html> --selector <locator> [--selector <locator>] [options]
  selector-shakedown --config <file.json> [--json] [--trials] [--snippets]

The target is the element you mean. Without --target it is whatever the first
--selector finds. Locators may be CSS, XPath, or Playwright calls such as
"getByRole('button', { name: 'Save' })". Use - to read the page from stdin.

Options
  -t, --target <locator>      Locator that finds the target on the original page
  -s, --selector <locator>    Locator to test; repeat for more
  -f, --selectors <file>      File with one locator per line ("# " starts a comment)
      --no-generate           Test only your locators
      --runs <n>              Trials per mutation type, up to ${MAX_RUNS} (default ${DEFAULT_RUNS})
      --seed <text>           Seed (default "${DEFAULT_SEED}")
      --mutation <id>         Use only this mutation type; repeat for more
      --rules <file>          JSON file with change rules of your own, tested as well
      --test-id <attribute>   Attribute for getByTestId (default data-testid)
      --json                  Print JSON instead of a table
      --trials                Include every trial in the JSON
      --snippets              Print Playwright, Cypress and plain JS snippets
      --min-survival <0-100>  Exit 1 if one of your locators survives less often
      --fail-on-wrong         Exit 1 if one of your locators finds a wrong element
  -c, --config <file>         JSON file that lists several targets; one summary
                              and one exit code for all of them
  -v, --version               Show the version
  -h, --help                  Show this help

Mutation types
${MUTATIONS.map((m) => `  ${m.id.padEnd(18)}${m.label}`).join('\n')}

Exit codes: 0 done, 1 a check failed, 2 bad input`;

/** "# note" is a comment in a locator file. "#save" is a locator. */
const COMMENT = /^#(\s|#|$)/;

class InputError extends Error {}

/** Where the command writes, so that it can also be run without starting a process. */
export interface Output {
  out(text: string): void;
  err(text: string): void;
}

function readOptions(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    allowNegative: true,
    options: {
      target: { type: 'string', short: 't' },
      selector: { type: 'string', short: 's', multiple: true },
      selectors: { type: 'string', short: 'f' },
      generate: { type: 'boolean', default: true },
      runs: { type: 'string' },
      seed: { type: 'string' },
      mutation: { type: 'string', multiple: true },
      rules: { type: 'string' },
      config: { type: 'string', short: 'c' },
      'test-id': { type: 'string' },
      json: { type: 'boolean' },
      trials: { type: 'boolean' },
      snippets: { type: 'boolean' },
      'min-survival': { type: 'string' },
      'fail-on-wrong': { type: 'boolean' },
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  return { values, positionals };
}

const percent = (part: number, whole: number) => (whole ? `${Math.round((100 * part) / whole)}%` : '-');

function table(rows: string[][]): string {
  const widths = (rows[0] ?? []).map((_, i) => Math.max(...rows.map((row) => (row[i] ?? '').length)));
  return rows
    .map((row) => row.map((cell, i) => (i === row.length - 1 ? cell : cell.padStart(widths[i] ?? 0))).join('  '))
    .join('\n');
}

function reason(report: LocatorReport): string {
  const { baseline } = report;
  if (baseline.outcome === 'invalid') return baseline.error;
  if (baseline.outcome === 'missing') return 'finds nothing on the original page';
  if (baseline.outcome === 'wrong') return `finds a different element: ${baseline.found}`;
  return `finds ${baseline.matches} elements on the original page`;
}

function printReport(report: Report, { out }: Output, footer = true) {
  const trials = report.trials.length;
  out(`Target  ${report.target}`);
  out(`Trials  ${trials} changed copies of the page (seed "${report.seed}", ${report.runs} per mutation type)`);
  const skipped = report.mutations.filter((m) => m.trials === 0);
  if (skipped.length) out(`Skipped ${skipped.map((m) => m.id).join(', ')}: nothing on this page to change`);
  if (report.tested.length) {
    out('');
    out(table([
      ['SURVIVED', 'WRONG', 'AMBIGUOUS', 'NOTHING', 'LOCATOR'],
      ...report.tested.map((r) => [
        `${r.survived}/${r.trials} ${percent(r.survived, r.trials).padStart(4)}`,
        String(r.wrong), String(r.ambiguous), String(r.missing),
        `${r.text}${r.source === 'custom' ? '  (yours)' : ''}`,
      ]),
    ]));
  }
  if (report.rejected.length) {
    out('\nNot tested, because they do not find the target alone:');
    for (const r of report.rejected) out(`  ${r.text}: ${reason(r)}`);
  }
  const pick = report.recommendation;
  if (pick) {
    out(`\nPrimary   ${pick.primary.text}`);
    for (const fallback of pick.fallbacks) out(`Fallback  ${fallback.text}`);
    if (pick.fallbacks.length) {
      out(`Together  ${pick.chain.survived}/${pick.chain.trials} survived, ${pick.chain.wrong} wrong element`);
    }
  } else {
    out('\nNo locator is worth recommending for this element.');
  }
  if (footer) out('\nThese rates describe the synthetic changes above, not the odds on a real site.');
}

/** One page, one target and the locators to test on it. */
interface Job {
  page: string;
  target?: string;
  locators: string[];
  generate: boolean;
  runs: number;
  seed?: string;
  mutations?: string[];
  testId?: string;
  minimum: number | null;
  failOnWrong: boolean;
  rules: readonly Mutation[];
}

function checkNumbers(job: Pick<Job, 'runs' | 'minimum' | 'testId'>, names: { runs: string; minimum: string; testId: string }) {
  if (!Number.isInteger(job.runs) || job.runs < 1 || job.runs > MAX_RUNS) throw new InputError(`${names.runs} must be a whole number from 1 to ${MAX_RUNS}`);
  if (job.minimum !== null && !(job.minimum >= 0 && job.minimum <= 100)) throw new InputError(`${names.minimum} must be from 0 to 100`);
  if (job.testId !== undefined && !/^[a-zA-Z_][\w-]*$/.test(job.testId)) throw new InputError(`${names.testId} must be an attribute name`);
}

/** Some editors start a file with a byte order mark, which would break JSON and the first locator. */
function readText(file: string, what: string): string {
  try {
    return readFileSync(file === '-' ? 0 : file, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    throw new InputError(`Cannot read the ${what} ${file}`);
  }
}

function readJson(file: string, what: string): unknown {
  const text = readText(file, what);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new InputError(`The ${what} ${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function readRules(input: unknown): Mutation[] {
  try {
    return parseRules(input);
  } catch (error) {
    if (error instanceof RuleError) throw new InputError(error.message);
    throw error;
  }
}

/** Why one of the user's locators fails the checks, or null when it passes. */
function failure(r: LocatorReport, { minimum, failOnWrong }: Pick<Job, 'minimum' | 'failOnWrong'>): string | null {
  if (r.baseline.outcome !== 'survived') return reason(r);
  // A check that tested nothing must not look like a pass.
  if (r.trials === 0) return 'not tested, because the chosen changes found nothing to change on this page';
  const why: string[] = [];
  if (minimum !== null && r.survived * 100 < minimum * r.trials) why.push(`survived ${r.survived} of ${r.trials}, below ${minimum}%`);
  if (failOnWrong && r.wrong > 0) why.push(`found the wrong element in ${r.wrong} of ${r.trials}`);
  return why.length ? why.join(' and ') : null;
}

function runJob(job: Job) {
  const html = readText(job.page, 'page');
  // jsdom does not run scripts or load resources unless it is told to.
  const parse = (text: string) => new JSDOM(text).window.document;
  const doc = openPage(parse(html), parse);
  const resolverOptions = job.testId ? { testIdAttribute: job.testId } : {};
  const targetText = job.target ?? job.locators[0];
  if (!targetText) throw new InputError('Give --target or at least one --selector.');
  const found = new Resolver(doc, resolverOptions).find(parseLocator(targetText));
  const target = found[0];
  if (!target || found.length > 1) {
    throw new InputError(`The target must match exactly one element, but ${targetText} matches ${found.length}`);
  }
  let report: Report;
  try {
    report = shakedown(doc, target, {
      ...resolverOptions,
      runs: job.runs,
      locators: job.locators,
      generate: job.generate,
      extraMutations: job.rules,
      ...(job.seed === undefined ? {} : { seed: job.seed }),
      ...(job.mutations ? { mutations: job.mutations } : {}),
    });
  } catch (error) {
    if (error instanceof RuleError) throw new InputError(error.message);
    throw error;
  }
  const snippets = report.recommendation ? exportSnippets(report.recommendation, { ...resolverOptions, shadow: report.targetInShadow, tested: report.tested }) : null;
  const own = [...report.tested, ...report.rejected].filter((r) => r.source === 'custom');
  const checking = job.minimum !== null || job.failOnWrong;
  const failed = own.flatMap((r) => {
    const why = checking ? failure(r, job) : null;
    return why ? [{ text: r.text, why }] : [];
  });
  return { report, snippets, failed };
}

function reportAsJson(report: Report, snippets: Snippets | null, show: { snippets?: boolean | undefined; trials?: boolean | undefined }) {
  const { trials, recommendation, ...rest } = report;
  return {
    ...rest,
    recommendation: recommendation && {
      primary: recommendation.primary.text,
      fallbacks: recommendation.fallbacks.map((r) => r.text),
      chain: recommendation.chain,
    },
    ...(show.snippets ? { snippets } : {}),
    ...(show.trials ? { trials } : {}),
  };
}

const snippetText = (snippets: Snippets) =>
  `\n--- Playwright\n${snippets.playwright}\n--- Cypress\n${snippets.cypress}\n--- Plain JS\n${snippets.javascript}`;

// --- Config file: several targets in one run ---------------------------

const SHARED_KEYS = ['seed', 'runs', 'testId', 'generate', 'mutations', 'minSurvival', 'failOnWrong'] as const;
export const CONFIG_KEYS = [...SHARED_KEYS, 'page', 'rules', 'targets'];
export const TARGET_KEYS = [...SHARED_KEYS, 'name', 'page', 'target', 'selectors'];
const NOT_WITH_CONFIG = ['target', 'selector', 'selectors', 'runs', 'seed', 'mutation', 'test-id', 'min-survival', 'fail-on-wrong', 'rules'] as const;

type Settings = Partial<Pick<Job, 'seed' | 'runs' | 'testId' | 'generate' | 'mutations' | 'failOnWrong'>> & { minimum?: number };

function readSettings(raw: Record<string, unknown>, at: string): Settings {
  const out: Settings = {};
  const type = (key: string, wanted: string, ok: boolean) => {
    if (!ok) throw new InputError(`${at}: "${key}" must be ${wanted}`);
  };
  if (raw.seed !== undefined) { type('seed', 'text', typeof raw.seed === 'string'); out.seed = raw.seed as string; }
  if (raw.runs !== undefined) { type('runs', 'a number', typeof raw.runs === 'number'); out.runs = raw.runs as number; }
  if (raw.testId !== undefined) { type('testId', 'text', typeof raw.testId === 'string'); out.testId = raw.testId as string; }
  if (raw.generate !== undefined) { type('generate', 'true or false', typeof raw.generate === 'boolean'); out.generate = raw.generate as boolean; }
  if (raw.failOnWrong !== undefined) { type('failOnWrong', 'true or false', typeof raw.failOnWrong === 'boolean'); out.failOnWrong = raw.failOnWrong as boolean; }
  if (raw.minSurvival !== undefined) { type('minSurvival', 'a number', typeof raw.minSurvival === 'number'); out.minimum = raw.minSurvival as number; }
  if (raw.mutations !== undefined) {
    type('mutations', 'a list of ids', Array.isArray(raw.mutations) && raw.mutations.every((m) => typeof m === 'string') && raw.mutations.length > 0);
    out.mutations = raw.mutations as string[];
  }
  return out;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function readConfig(file: string): Array<Job & { name: string }> {
  const raw = readJson(file, 'config file');
  if (!isObject(raw)) throw new InputError('The config file must hold an object with a "targets" list');
  for (const key of Object.keys(raw)) {
    if (!CONFIG_KEYS.includes(key)) throw new InputError(`Config file: unknown field "${key}". Known: ${CONFIG_KEYS.join(', ')}`);
  }
  const folder = dirname(resolve(file));
  const shared = readSettings(raw, 'Config file');
  if (raw.page !== undefined && typeof raw.page !== 'string') throw new InputError('Config file: "page" must be a file path');
  let rules: Mutation[] = [];
  if (typeof raw.rules === 'string') rules = readRules(readJson(resolve(folder, raw.rules), 'rules file'));
  else if (raw.rules !== undefined) rules = readRules(raw.rules);
  if (!Array.isArray(raw.targets) || raw.targets.length === 0) throw new InputError('Config file: "targets" must be a list with at least one entry');

  const names = new Set<string>();
  return raw.targets.map((entry, i) => {
    const fallbackName = `Target ${i + 1}`;
    if (!isObject(entry)) throw new InputError(`${fallbackName} must be an object`);
    const name = entry.name === undefined ? fallbackName : entry.name;
    if (typeof name !== 'string' || !name.trim()) throw new InputError(`${fallbackName}: "name" must be text`);
    if (names.has(name)) throw new InputError(`Two targets are named "${name}"`);
    names.add(name);
    for (const key of Object.keys(entry)) {
      if (!TARGET_KEYS.includes(key)) throw new InputError(`${name}: unknown field "${key}". Known: ${TARGET_KEYS.join(', ')}`);
    }
    const page = entry.page ?? raw.page;
    if (typeof page !== 'string' || !page) throw new InputError(`${name}: give "page", here or at the top of the file`);
    if (entry.target !== undefined && (typeof entry.target !== 'string' || !entry.target)) throw new InputError(`${name}: "target" must be a locator as text`);
    const selectors = entry.selectors;
    if (!Array.isArray(selectors) || selectors.length === 0 || !selectors.every((s) => typeof s === 'string' && s.trim())) {
      throw new InputError(`${name}: "selectors" must be a list with at least one locator`);
    }
    const settings = { ...shared, ...readSettings(entry, name) };
    const job = {
      name,
      page: resolve(folder, page),
      ...(typeof entry.target === 'string' ? { target: entry.target } : {}),
      locators: selectors as string[],
      generate: settings.generate ?? false,
      runs: settings.runs ?? DEFAULT_RUNS,
      ...(settings.seed === undefined ? {} : { seed: settings.seed }),
      ...(settings.mutations ? { mutations: settings.mutations } : {}),
      ...(settings.testId === undefined ? {} : { testId: settings.testId }),
      minimum: settings.minimum ?? null,
      failOnWrong: settings.failOnWrong ?? false,
      rules,
    };
    checkNumbers(job, { runs: `${name}: "runs"`, minimum: `${name}: "minSurvival"`, testId: `${name}: "testId"` });
    return job;
  });
}

function executeConfig(file: string, values: ReturnType<typeof readOptions>['values'], output: Output): number {
  const { out, err } = output;
  for (const option of NOT_WITH_CONFIG) {
    if (values[option] !== undefined) throw new InputError(`--${option} cannot be used with --config. Put it in the config file`);
  }
  if (!values.generate) throw new InputError('--no-generate cannot be used with --config. Put "generate" in the config file');
  const jobs = readConfig(file);
  // Every target is read and run before anything is printed, so bad input never leaves half a report.
  const results = jobs.map((job) => {
    try {
      return { job, ...runJob(job) };
    } catch (error) {
      throw new InputError(`${job.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
  const checked = results.reduce((sum, r) => sum + r.job.locators.length, 0);
  const failures = results.flatMap((r) => r.failed.map((f) => ({ target: r.job.name, locator: f.text, reason: f.why })));
  const summary = { targets: results.length, locators: checked, failed: failures.length };

  if (values.json) {
    out(JSON.stringify({
      summary,
      failures,
      targets: results.map((r) => ({
        name: r.job.name,
        passed: r.failed.length === 0,
        report: reportAsJson(r.report, r.snippets, values),
      })),
    }, null, 2));
  } else {
    for (const r of results) {
      out(`=== ${r.job.name}`);
      printReport(r.report, output, false);
      if (values.snippets && r.snippets) out(snippetText(r.snippets));
      out('');
    }
    out(`${summary.targets} target${summary.targets === 1 ? '' : 's'}, ${checked} of your locators, ${failures.length} failed a check`);
    out('These rates describe the synthetic changes above, not the odds on a real site.');
  }
  for (const failure of failures) err(`Check failed: ${failure.target}: ${failure.locator}: ${failure.reason}`);
  return failures.length ? 1 : 0;
}

function execute(args: string[], output: Output): number {
  const { out, err } = output;
  const { values, positionals } = readOptions(args);
  if (values.help) {
    out(HELP);
    return 0;
  }
  if (values.version) {
    // package.json sits one folder up from both src/ and dist/.
    out((JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version);
    return 0;
  }
  if (values.config !== undefined) {
    if (positionals.length) throw new InputError('With --config, pages are named in the config file, not on the command line');
    return executeConfig(values.config, values, output);
  }
  const [file, ...extra] = positionals;
  if (!file) throw new InputError('Give an HTML file. See --help.');
  if (extra.length) throw new InputError(`Unexpected argument "${extra[0]}". Put quotes around locators.`);

  const locators = [...(values.selector ?? [])];
  if (values.selectors) {
    locators.push(...readText(values.selectors, 'locator file').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !COMMENT.test(l)));
  }
  if (!values.target && !locators[0]) throw new InputError('Give --target or at least one --selector.');
  const job: Job = {
    page: file,
    ...(values.target === undefined ? {} : { target: values.target }),
    locators,
    generate: values.generate,
    runs: values.runs === undefined ? DEFAULT_RUNS : Number(values.runs),
    ...(values.seed === undefined ? {} : { seed: values.seed }),
    ...(values.mutation ? { mutations: values.mutation } : {}),
    ...(values['test-id'] === undefined ? {} : { testId: values['test-id'] }),
    minimum: values['min-survival'] === undefined ? null : Number(values['min-survival']),
    failOnWrong: values['fail-on-wrong'] ?? false,
    rules: values.rules === undefined ? [] : readRules(readJson(values.rules, 'rules file')),
  };
  checkNumbers(job, { runs: '--runs', minimum: '--min-survival', testId: '--test-id' });
  if ((job.minimum !== null || job.failOnWrong) && locators.length === 0) {
    throw new InputError('--min-survival and --fail-on-wrong check your own locators, so give at least one --selector');
  }

  const { report, snippets, failed } = runJob(job);
  if (values.json) {
    out(JSON.stringify(reportAsJson(report, snippets, values), null, 2));
  } else {
    printReport(report, output);
    if (values.snippets && snippets) out(snippetText(snippets));
  }
  for (const r of failed) err(`Check failed: ${r.text}: ${r.why}`);
  return failed.length ? 1 : 0;
}

/** Runs the command and returns its exit code. */
export function runCommand(args: string[], output: Output): number {
  try {
    return execute(args, output);
  } catch (error) {
    output.err(`selector-shakedown: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
}
