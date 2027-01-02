import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { runCommand } from '../src/command.js';

const examples = fileURLToPath(new URL('../examples/', import.meta.url));
const folder = mkdtempSync(join(tmpdir(), 'shakedown-config-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

function run(...args: string[]) {
  let stdout = '';
  let stderr = '';
  const status = runCommand(args, { out: (text) => void (stdout += `${text}\n`), err: (text) => void (stderr += `${text}\n`) });
  return { status, stdout, stderr };
}

let files = 0;
/** Writes a config file next to nothing else; pages are named by full path. */
function config(content: unknown): string {
  const file = join(folder, `config-${++files}.json`);
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return file;
}
const product = join(examples, 'product-page.html');
const listing = join(examples, 'shop-listing.html');
const good = { name: 'Add to cart', page: product, target: '#add-to-cart', selectors: ['#add-to-cart'] };
const risky = { name: 'Second card', page: listing, selectors: ['li:nth-child(2) button'] };

describe('rules file on the command line', () => {
  const rules = join(examples, 'rules.json');
  it('adds the rules to the run', () => {
    const result = run(product, '-t', '#add-to-cart', '-s', "getByTestId('add-to-cart')", '--no-generate', '--runs', '2', '--rules', rules, '--json');
    expect(result.status).toBe(0);
    const report = JSON.parse(result.stdout);
    expect(report.mutations.map((m: { id: string }) => m.id)).toEqual(expect.arrayContaining(['edit-text', 'test-id-renamed', 'button-copy', 'card-wrapper']));
    expect(report.tested[0].byMutation['test-id-renamed']).toMatchObject({ survived: 0, missing: 2 });
  });
  it('lets --mutation pick a rule, and fails the check that rule breaks', () => {
    const args = [product, '-s', "getByTestId('add-to-cart')", '--runs', '2', '--rules', rules, '--mutation', 'test-id-renamed'];
    expect(run(...args, '--min-survival', '50')).toMatchObject({ status: 1, stderr: expect.stringContaining("Check failed: getByTestId('add-to-cart')") });
    expect(run(product, '-s', '#add-to-cart', '--runs', '2', '--rules', rules, '--mutation', 'test-id-renamed', '--min-survival', '100').status).toBe(0);
  });
  it('does not know the rule ids without the file', () => {
    expect(run(product, '-t', '#add-to-cart', '--mutation', 'test-id-renamed')).toMatchObject({ status: 2, stderr: expect.stringContaining('Unknown mutation') });
  });
  it('explains a bad rules file with exit code 2', () => {
    expect(run(product, '-t', '#add-to-cart', '--rules', join(folder, 'missing.json'))).toMatchObject({ status: 2, stderr: expect.stringContaining('Cannot read the rules file') });
    expect(run(product, '-t', '#add-to-cart', '--rules', config('{ nope'))).toMatchObject({ status: 2, stderr: expect.stringContaining('not valid JSON') });
    expect(run(product, '-t', '#add-to-cart', '--rules', config([{ id: 'a', steps: [{ action: 'explode' }] }])))
      .toMatchObject({ status: 2, stderr: expect.stringContaining('"action" must be one of') });
    expect(run(product, '-t', '#add-to-cart', '--rules', config([{ id: 'a', steps: [{ action: 'wrap', where: 'p[' }] }])))
      .toMatchObject({ status: 2, stderr: expect.stringContaining('is not a CSS selector') });
  });
});

describe('config file with several targets', () => {
  it('runs every target and prints one summary', () => {
    const result = run('--config', config({ runs: 2, targets: [good, risky] }));
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('=== Add to cart');
    expect(result.stdout).toContain('=== Second card');
    expect(result.stdout).toContain('2 targets, 2 of your locators, 0 failed a check');
    expect(result.stdout.match(/synthetic/g)).toHaveLength(1);
    expect(result.stderr).toBe('');
  });
  it('exits with 1 and names the target and locator when a check fails', () => {
    const result = run('--config', config({ runs: 5, failOnWrong: true, targets: [good, risky] }));
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/^Check failed: Second card: li:nth-child\(2\) button: found the wrong element in \d+ of \d+\n$/);
    expect(result.stdout).toContain('1 failed a check');
  });
  it('lets one target set its own limits', () => {
    const strict = config({ runs: 5, minSurvival: 100, targets: [good, { ...risky, minSurvival: 1 }] });
    expect(run('--config', strict).status).toBe(1); // #add-to-cart does not survive everything
    const loose = config({ runs: 5, minSurvival: 1, targets: [good, { ...risky, failOnWrong: true }] });
    expect(run('--config', loose).stderr).toMatch(/^Check failed: Second card: li:nth-child\(2\) button: found the wrong element in \d+ of \d+\n$/);
  });
  it('fails a locator that does not find the target on the original page', () => {
    const result = run('--config', config({ runs: 2, minSurvival: 1, targets: [{ ...good, selectors: ['#add-to-cart', '.nope'] }] }));
    expect(result).toMatchObject({ status: 1, stderr: 'Check failed: Add to cart: .nope: finds nothing on the original page\n' });
  });
  it('tests only your locators unless "generate" is on', () => {
    const off = JSON.parse(run('--config', config({ runs: 1, targets: [good] }), '--json').stdout);
    const on = JSON.parse(run('--config', config({ runs: 1, generate: true, targets: [good] }), '--json').stdout);
    expect(off.targets[0].report.tested).toHaveLength(1);
    expect(on.targets[0].report.tested.length).toBeGreaterThan(1);
  });
  it('prints JSON with a summary, the failures and one report per target', () => {
    const result = run('--config', config({ runs: 5, failOnWrong: true, targets: [good, risky] }), '--json', '--snippets', '--trials');
    const output = JSON.parse(result.stdout);
    expect(output.summary).toEqual({ targets: 2, locators: 2, failed: 1 });
    expect(output.failures).toEqual([{ target: 'Second card', locator: 'li:nth-child(2) button', reason: expect.stringMatching(/^found the wrong element in \d+ of \d+$/) }]);
    expect(output.targets.map((t: { name: string; passed: boolean }) => [t.name, t.passed])).toEqual([['Add to cart', true], ['Second card', false]]);
    expect(output.targets[0].report.snippets.playwright).toContain('#add-to-cart');
    expect(output.targets[0].report.trials.length).toBeGreaterThan(5);
    expect(result.status).toBe(1);
  });
  it('reads pages and rules relative to the config file', () => {
    const result = run('--config', join(examples, 'shakedown.config.json'));
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('3 targets, 4 of your locators, 1 failed a check');
    expect(result.stdout).toContain('Skipped button-copy');
    expect(result.stderr).toMatch(/^Check failed: Second card on the listing: li:nth-child\(2\) button: survived \d+ of \d+, below 80% and found the wrong element in \d+ of \d+\n$/);
  });
  it('takes rules written in the config file itself', () => {
    const rules = [{ id: 'no-ids', steps: [{ action: 'remove-attribute', name: 'id' }] }];
    const result = run('--config', config({ runs: 1, mutations: ['no-ids'], minSurvival: 50, rules, targets: [good] }));
    expect(result).toMatchObject({ status: 1, stderr: 'Check failed: Add to cart: #add-to-cart: survived 0 of 1, below 50%\n' });
  });
  it('fails a target where the chosen changes had nothing to change', () => {
    const file = config({ runs: 2, mutations: ['quiet'], rules: [{ id: 'quiet', steps: [{ action: 'remove-attribute', name: 'data-nope' }] }], failOnWrong: true, targets: [good] });
    expect(run('--config', file)).toMatchObject({ status: 1, stderr: expect.stringContaining('#add-to-cart: not tested, because') });
  });
  it('accepts a file that starts with a byte order mark', () => {
    expect(run('--config', config(`\uFEFF${JSON.stringify({ runs: 1, targets: [good] })}`)).status).toBe(0);
  });
  it('gives the same output for the same file', () => {
    const file = config({ runs: 3, seed: 'again', targets: [good, risky] });
    expect(run('--config', file, '--json').stdout).toBe(run('--config', file, '--json').stdout);
  });

  const bad: Array<[string, unknown, string]> = [
    ['not JSON', '{ targets', 'not valid JSON'],
    ['a list instead of an object', [good], 'must hold an object'],
    ['no targets', { targets: [] }, '"targets" must be a list with at least one entry'],
    ['a misspelt top-level field', { minSurvial: 80, targets: [good] }, 'unknown field "minSurvial"'],
    ['a misspelt target field', { targets: [{ ...good, selector: ['a'] }] }, 'Add to cart: unknown field "selector"'],
    ['a target without a page', { targets: [{ name: 'x', selectors: ['p'] }] }, 'x: give "page"'],
    ['a target without selectors', { targets: [{ name: 'x', page: product }] }, 'x: "selectors" must be a list'],
    ['two targets with one name', { targets: [good, good] }, 'Two targets are named "Add to cart"'],
    ['runs out of range', { runs: 0, targets: [good] }, 'Add to cart: "runs" must be a whole number'],
    ['runs as text', { runs: '5', targets: [good] }, '"runs" must be a number'],
    ['minSurvival out of range', { targets: [{ ...good, minSurvival: 101 }] }, 'Add to cart: "minSurvival" must be from 0 to 100'],
    ['a page that is not there', { targets: [{ ...good, page: 'nope.html' }] }, 'Add to cart: Cannot read the page'],
    ['a target that matches several elements', { targets: [{ ...risky, target: '.btn' }] }, 'Second card: The target must match exactly one element, but .btn matches 4'],
    ['a target locator that cannot be read', { targets: [{ ...good, target: 'li[' }] }, 'Add to cart: '],
    ['an unknown mutation id', { mutations: ['nope'], targets: [good] }, 'Unknown mutation "nope"'],
    ['a bad rule', { rules: [{ id: 'edit-text', steps: [] }], targets: [good] }, 'built-in change'],
  ];
  for (const [name, content, message] of bad) {
    it(`refuses ${name} with exit code 2 and prints no report`, () => {
      const result = run('--config', config(content));
      expect(result.status).toBe(2);
      expect(result.stderr).toContain(message);
      expect(result.stdout).toBe('');
    });
  }
  it('refuses a missing config file', () => {
    expect(run('--config', join(folder, 'missing.json'))).toMatchObject({ status: 2, stderr: expect.stringContaining('Cannot read the config file') });
  });
  it('refuses command line options that belong in the file', () => {
    const file = config({ targets: [good] });
    expect(run('--config', file, '--runs', '3')).toMatchObject({ status: 2, stderr: expect.stringContaining('--runs cannot be used with --config') });
    expect(run('--config', file, '-s', 'p')).toMatchObject({ status: 2, stderr: expect.stringContaining('--selector cannot be used with --config') });
    expect(run('--config', file, '--no-generate')).toMatchObject({ status: 2, stderr: expect.stringContaining('--no-generate cannot be used with --config') });
    expect(run('--config', file, product)).toMatchObject({ status: 2, stderr: expect.stringContaining('pages are named in the config file') });
  });
});
