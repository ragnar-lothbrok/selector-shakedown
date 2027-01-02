import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { runCommand } from '../src/command.js';

const root = fileURLToPath(new URL('..', import.meta.url));

/** Runs the command in this process. Starting Node and jsdom for every check made these tests depend on how busy the machine was. */
function run(...args: string[]) {
  let stdout = '';
  let stderr = '';
  const status = runCommand(args.map((arg) => (arg.startsWith('examples/') ? join(root, arg) : arg)), {
    out: (text) => void (stdout += `${text}\n`),
    err: (text) => void (stderr += `${text}\n`),
  });
  return { status, stdout, stderr };
}

const folder = mkdtempSync(join(tmpdir(), 'shakedown-cli-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const rulesFile = join(folder, 'rules.json');
writeFileSync(rulesFile, JSON.stringify([{ id: 'quiet', steps: [{ action: 'remove-attribute', name: 'data-nope' }] }]));

describe('cli', () => {
  it('prints a table', () => {
    const result = run('examples/product-page.html', '-t', '#add-to-cart', '--runs', '3');
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('SURVIVED  WRONG');
    expect(result.stdout).toContain('Primary');
    expect(result.stdout).toContain('synthetic');
  });
  it('prints JSON', () => {
    const result = run('examples/shop-listing.html', '-s', 'li:nth-child(2) button', '--no-generate', '--runs', '2', '--json', '--trials');
    const report = JSON.parse(result.stdout);
    expect(report.tested).toHaveLength(1);
    expect(report.trials.length).toBeGreaterThan(5);
  });
  it('fails a check with exit code 1', () => {
    const args = ['examples/shop-listing.html', '-s', 'li:nth-child(2) button', '--runs', '5'];
    expect(run(...args, '--fail-on-wrong').status).toBe(1);
    expect(run(...args, '--min-survival', '99').status).toBe(1);
    expect(run(...args, '--min-survival', '1').status).toBe(0);
  });
  it('does not pass a check when no trial ran', () => {
    const args = ['examples/signup-form.html', '-s', 'h1', '--no-generate', '--runs', '3', '--mutation', 'quiet', '--rules', rulesFile];
    expect(run(...args)).toMatchObject({ status: 0, stderr: '' }); // no check asked for
    for (const check of [['--min-survival', '1'], ['--fail-on-wrong']]) {
      expect(run(...args, ...check)).toMatchObject({ status: 1, stderr: 'Check failed: h1: not tested, because the chosen changes found nothing to change on this page\n' });
    }
  });
  it('says why a check failed', () => {
    const result = run('examples/shop-listing.html', '-s', 'li:nth-child(2) button', '--runs', '5', '--min-survival', '99', '--fail-on-wrong');
    expect(result.stderr).toMatch(/^Check failed: li:nth-child\(2\) button: survived \d+ of 45, below 99% and found the wrong element in \d+ of 45\n$/);
  });
  it('reads a locator file with comments, blank lines and a byte order mark', () => {
    const file = join(folder, 'locators.txt');
    // "#add-to-cart" is an id selector, not a comment.
    writeFileSync(file, '\uFEFF#add-to-cart\r\n\n# a comment\n#\n## another\n.main-action\n');
    const report = JSON.parse(run('examples/product-page.html', '-f', file, '--no-generate', '--runs', '1', '--json').stdout);
    expect(report.tested.map((r: { text: string }) => r.text).sort()).toEqual(['#add-to-cart', '.main-action']);
    expect(run('examples/product-page.html', '-f', join(folder, 'nope.txt'))).toMatchObject({ status: 2, stderr: expect.stringContaining('Cannot read the locator file') });
  });
  it('prints snippets, the version and the help', () => {
    expect(run('examples/product-page.html', '-t', '#add-to-cart', '--runs', '2', '--snippets').stdout).toMatch(/--- Playwright[^]*--- Cypress[^]*--- Plain JS/);
    expect(run('--version').stdout).toBe(`${JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version}\n`);
    expect(run('-h').stdout).toContain('Usage');
  });
  it('explains bad input with exit code 2', () => {
    expect(run('examples/shop-listing.html', '-t', 'h1', '--runs', '1001').stderr).toContain('from 1 to 1000');
    expect(run('examples/shop-listing.html', '-t', 'h1', '--fail-on-wrong').stderr).toContain('give at least one --selector');
    expect(run('examples/shop-listing.html', 'li', '-t', 'h1').stderr).toContain('Put quotes around locators');
    expect(run('examples/shop-listing.html', '-t', '.btn')).toMatchObject({ status: 2, stderr: expect.stringContaining('matches 4') });
    expect(run('nope.html', '-t', 'p').status).toBe(2);
    expect(run().status).toBe(2);
  });
});

describe('built command', () => {
  // A private folder, so a build running at the same time cannot change the files under test.
  const outDir = mkdtempSync(join(root, '.test-build-'));
  afterAll(() => rmSync(outDir, { recursive: true, force: true }));

  // Slow for a good reason: it runs the compiler and starts Node, so it gets more than the default 5 seconds.
  it('compiles, runs and passes on output and exit code', () => {
    const tsc = join(root, 'node_modules/typescript/bin/tsc');
    const built = spawnSync(process.execPath, [tsc, '-p', 'tsconfig.build.json', '--outDir', outDir], { cwd: root, encoding: 'utf8' });
    expect(built.status, built.stdout + built.stderr).toBe(0);
    const args = ['examples/shop-listing.html', '-s', 'li:nth-child(2) button', '--runs', '2', '--fail-on-wrong'];
    const result = spawnSync(process.execPath, [join(outDir, 'cli.js'), ...args], { cwd: root, encoding: 'utf8' });
    expect(result.stdout).toContain('SURVIVED  WRONG');
    expect(result.stderr).toContain('Check failed: li:nth-child(2) button');
    expect(result.status).toBe(1);
  }, 60_000);
});
