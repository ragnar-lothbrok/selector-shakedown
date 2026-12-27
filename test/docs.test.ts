import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runCommand } from '../src/command.js';
import * as engine from '../src/engine/index.js';

/*
 * The pages in docs/ are written by hand. These checks fail when the code
 * gains an option, an export, a kind of change or a report field that the
 * pages do not mention.
 */
const docs = fileURLToPath(new URL('../docs/', import.meta.url));
const read = (file: string) => readFileSync(docs + file, 'utf8');
const pages = readdirSync(docs).filter((file) => file.endsWith('.html'));

function command(...args: string[]) {
  let stdout = '';
  const status = runCommand(args, { out: (text) => void (stdout += `${text}\n`), err: () => {} });
  return { status, stdout };
}

/** Field names in a value, leaving out objects whose keys are ids. */
function fieldNames(value: unknown, names = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((item) => fieldNames(item, names));
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      names.add(key);
      if (['byMutation', 'hits'].includes(key)) Object.values(inner as object).forEach((item) => fieldNames(item, names));
      else if (key !== 'locator') fieldNames(inner, names);
    }
  }
  return names;
}

describe('docs', () => {
  it('lists every command line option and exit code', () => {
    const help = command('--help').stdout;
    const page = read('cli.html');
    const options = new Set(help.match(/--[a-z][a-z-]+/g));
    expect(options.size).toBeGreaterThan(10);
    for (const option of options) expect(page, option).toContain(`<code>${option}</code>`);
    for (const short of help.match(/(?<= )-[a-z](?=,)/g) ?? []) expect(page, short).toContain(`<code>${short}</code>`);
    expect(help).toContain('Exit codes: 0 done, 1 a check failed, 2 bad input');
    for (const code of ['0', '1', '2']) expect(page).toContain(`<td><code>${code}</code></td>`);
  });

  it('lists every kind of change', () => {
    const page = read('how-it-works.html');
    for (const { id } of engine.MUTATIONS) expect(page, id).toContain(`<td><code>${id}</code></td>`);
    expect(page.match(/<td><code>[a-z-]+<\/code><\/td>/g)).toHaveLength(engine.MUTATIONS.length);
  });

  it('lists every export of the module, with the real defaults', () => {
    const page = read('api.html');
    for (const name of Object.keys(engine)) expect(page, name).toMatch(new RegExp(`<code>(new )?${name}\\b`));
    expect(page).toContain(`<td><code>${engine.DEFAULT_RUNS}</code></td>`);
    expect(page).toContain(`<td><code>"${engine.DEFAULT_SEED}"</code></td>`);
  });

  it('describes every field of the JSON report', () => {
    const page = read('api.html');
    const example = fileURLToPath(new URL('../examples/shop-listing.html', import.meta.url));
    const { status, stdout } = command(example, '-t', 'li:nth-child(2) button', '-s', '.btn', '-s', 'li:nth-child(3) button', '-s', 'li[',
      '--runs', '2', '--json', '--trials', '--snippets');
    expect(status).toBe(0);
    const names = fieldNames(JSON.parse(stdout));
    expect(names.size).toBeGreaterThan(30);
    for (const name of names) expect(page, name).toContain(`<code>${name}</code>`);
  });

  it('links only to pages that exist and loads nothing from outside', () => {
    expect(pages.length).toBeGreaterThan(3);
    for (const file of pages) {
      const page = read(file);
      for (const [, href] of page.matchAll(/href="([^"#]+)(?:#[^"]*)?"/g)) {
        // The icon is an inline data: address, so it loads nothing.
        if (href === '../' || href?.startsWith('https://github.com/') || href?.startsWith('data:image/svg+xml,')) continue;
        expect(existsSync(docs + href), `${file} links to ${href}`).toBe(true);
      }
      expect(page, file).not.toMatch(/<script|<iframe| style="|<img[^>]+src="http|<link[^>]+href="http|@import|url\(/);
      expect(page, file).toContain("default-src 'none'");
    }
    expect(read('style.css')).not.toMatch(/@import|url\(/);
  });
});
