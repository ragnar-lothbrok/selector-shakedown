import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, ['dist/cli.js', ...args], { cwd: root, encoding: 'utf8' });

beforeAll(() => {
  const built = spawnSync('npm', ['run', 'build'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
  expect(built.status, built.stdout).toBe(0);
}, 60_000);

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
