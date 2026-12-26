import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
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
  it('explains bad input with exit code 2', () => {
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
