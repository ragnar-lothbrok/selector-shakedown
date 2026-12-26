import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { JSDOM } from 'jsdom';
import {
  DEFAULT_RUNS, DEFAULT_SEED, MUTATIONS, Resolver, exportSnippets, parseLocator, shakedown, type LocatorReport, type Report,
} from './engine/index.js';

const HELP = `selector-shakedown: see which locators survive page changes

Usage
  selector-shakedown <page.html> --target <locator> [options]
  selector-shakedown <page.html> --selector <locator> [--selector <locator>] [options]

The target is the element you mean. Without --target it is whatever the first
--selector finds. Locators may be CSS, XPath, or Playwright calls such as
"getByRole('button', { name: 'Save' })". Use - to read the page from stdin.

Options
  -t, --target <locator>      Locator that finds the target on the original page
  -s, --selector <locator>    Locator to test; repeat for more
  -f, --selectors <file>      File with one locator per line (# starts a comment)
      --no-generate           Test only your locators
      --runs <n>              Trials per mutation type (default ${DEFAULT_RUNS})
      --seed <text>           Seed (default "${DEFAULT_SEED}")
      --mutation <id>         Use only this mutation type; repeat for more
      --test-id <attribute>   Attribute for getByTestId (default data-testid)
      --json                  Print JSON instead of a table
      --trials                Include every trial in the JSON
      --snippets              Print Playwright, Cypress and plain JS snippets
      --min-survival <0-100>  Exit 1 if one of your locators survives less often
      --fail-on-wrong         Exit 1 if one of your locators finds a wrong element
  -h, --help                  Show this help

Mutation types
${MUTATIONS.map((m) => `  ${m.id.padEnd(18)}${m.label}`).join('\n')}

Exit codes: 0 done, 1 a check failed, 2 bad input`;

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
      'test-id': { type: 'string' },
      json: { type: 'boolean' },
      trials: { type: 'boolean' },
      snippets: { type: 'boolean' },
      'min-survival': { type: 'string' },
      'fail-on-wrong': { type: 'boolean' },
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

function printReport(report: Report, { out }: Output) {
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
  out('\nThese rates describe the synthetic changes above, not the odds on a real site.');
}

function execute(args: string[], output: Output): number {
  const { out, err } = output;
  const { values, positionals } = readOptions(args);
  if (values.help) {
    out(HELP);
    return 0;
  }
  const [file, ...extra] = positionals;
  if (!file) throw new InputError('Give an HTML file. See --help.');
  if (extra.length) throw new InputError(`Unexpected argument "${extra[0]}". Put quotes around locators.`);

  const locators = [...(values.selector ?? [])];
  if (values.selectors) {
    locators.push(...readFileSync(values.selectors, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
  }
  const targetText = values.target ?? locators[0];
  if (!targetText) throw new InputError('Give --target or at least one --selector.');
  const runs = values.runs === undefined ? DEFAULT_RUNS : Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > 1000) throw new InputError('--runs must be a whole number from 1 to 1000');
  const minimum = values['min-survival'] === undefined ? null : Number(values['min-survival']);
  if (minimum !== null && !(minimum >= 0 && minimum <= 100)) throw new InputError('--min-survival must be from 0 to 100');
  if (values['test-id'] !== undefined && !/^[a-zA-Z_][\w-]*$/.test(values['test-id'])) throw new InputError('--test-id must be an attribute name');
  if ((minimum !== null || values['fail-on-wrong']) && locators.length === 0) {
    throw new InputError('--min-survival and --fail-on-wrong check your own locators, so give at least one --selector');
  }

  // jsdom does not run scripts or load resources unless it is told to.
  const doc = new JSDOM(readFileSync(file === '-' ? 0 : file, 'utf8')).window.document;
  const resolverOptions = values['test-id'] ? { testIdAttribute: values['test-id'] } : {};
  const found = new Resolver(doc, resolverOptions).find(parseLocator(targetText));
  const target = found[0];
  if (!target || found.length > 1) {
    throw new InputError(`The target must match exactly one element, but ${targetText} matches ${found.length}`);
  }

  const report = shakedown(doc, target, {
    ...resolverOptions,
    runs,
    locators,
    generate: values.generate,
    ...(values.seed === undefined ? {} : { seed: values.seed }),
    ...(values.mutation ? { mutations: values.mutation } : {}),
  });
  const snippets = report.recommendation ? exportSnippets(report.recommendation, resolverOptions) : null;

  if (values.json) {
    const { trials, recommendation, ...rest } = report;
    out(JSON.stringify({
      ...rest,
      recommendation: recommendation && {
        primary: recommendation.primary.text,
        fallbacks: recommendation.fallbacks.map((r) => r.text),
        chain: recommendation.chain,
      },
      ...(values.snippets ? { snippets } : {}),
      ...(values.trials ? { trials } : {}),
    }, null, 2));
  } else {
    printReport(report, output);
    if (values.snippets && snippets) {
      out(`\n--- Playwright\n${snippets.playwright}\n--- Cypress\n${snippets.cypress}\n--- Plain JS\n${snippets.javascript}`);
    }
  }

  const own = [...report.tested, ...report.rejected].filter((r) => r.source === 'custom');
  const failed = own.filter((r) => {
    if (r.baseline.outcome !== 'survived') return minimum !== null || values['fail-on-wrong'];
    return (minimum !== null && r.survived * 100 < minimum * r.trials) || (values['fail-on-wrong'] && r.wrong > 0);
  });
  for (const r of failed) err(`Check failed: ${r.text}`);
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
