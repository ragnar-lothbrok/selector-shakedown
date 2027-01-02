import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { CONFIG_KEYS, TARGET_KEYS, runCommand } from '../src/command.js';
import * as engine from '../src/engine/index.js';
import type { SharedTest } from '../web/share.js';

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

describe('search details', () => {
  const base = 'https://ragnar-lothbrok.github.io/selector-shakedown/';
  const web = fileURLToPath(new URL('../web/', import.meta.url));
  const all: Array<[string, string]> = [['', readFileSync(`${web}index.html`, 'utf8')], ...pages.map((file): [string, string] => [file === 'index.html' ? 'docs/' : `docs/${file}`, read(file)])];

  it('gives every page its own title, description, address and preview picture', () => {
    const seen = new Set<string>();
    for (const [path, html] of all) {
      const doc = new JSDOM(html).window.document;
      const meta = (name: string) => doc.querySelector(`meta[name="${name}"], meta[property="${name}"]`)?.getAttribute('content') ?? '';
      const title = doc.title;
      const description = meta('description');
      expect(title.length, title).toBeLessThan(60);
      expect(description.length, description).toBeGreaterThanOrEqual(120);
      expect(description.length, description).toBeLessThanOrEqual(155);
      expect(seen.has(title) || seen.has(description), path).toBe(false);
      seen.add(title).add(description);
      expect(doc.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(base + path);
      expect([meta('og:title'), meta('twitter:title')]).toEqual([title, title]);
      expect([meta('og:description'), meta('twitter:description')]).toEqual([description, description]);
      expect([meta('og:url'), meta('og:image'), meta('twitter:image')]).toEqual([base + path, `${base}docs/preview.png`, `${base}docs/preview.png`]);
      expect(doc.documentElement.lang).toBe('en');
      expect(doc.querySelectorAll('h1')).toHaveLength(1);
      expect(doc.querySelector('link[rel="icon"]')).not.toBeNull();
      const levels = Array.from(doc.querySelectorAll('h1, h2, h3, h4'), (heading) => Number(heading.tagName[1]));
      levels.forEach((level, i) => i > 0 && expect(level - levels[i - 1]!, `${path} heading ${i}`).toBeLessThanOrEqual(1));
      for (const image of doc.querySelectorAll('img')) expect(image.alt.length, image.src).toBeGreaterThan(10);
    }
  });

  it('has a 1200 by 630 preview picture', () => {
    const png = readFileSync(`${docs}preview.png`);
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });

  it('describes the tool in structured data, without ratings or reviews', () => {
    const doc = new JSDOM(all[0]![1]).window.document;
    const data = JSON.parse(doc.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(data).toMatchObject({ '@type': 'WebApplication', name: 'Selector Shakedown', url: base, offers: { price: '0' } });
    expect(JSON.stringify(data)).not.toMatch(/"(aggregateRating|review)"/i);
  });

  it('lists every page in the sitemap, and points robots.txt at it', () => {
    const listed = Array.from(readFileSync(`${web}public/sitemap.xml`, 'utf8').matchAll(/<loc>(.*?)<\/loc>/g), (match) => match[1]);
    expect(listed.sort()).toEqual(all.map(([path]) => base + path).sort());
    expect(readFileSync(`${web}public/robots.txt`, 'utf8')).toContain(`Sitemap: ${base}sitemap.xml`);
  });
});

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

  it('lists every action a change rule can use, and no other', () => {
    const page = read('how-it-works.html');
    for (const action of engine.RULE_ACTIONS) expect(page, action).toContain(`<td class="action"><code>${action}</code></td>`);
    expect(page.match(/<td class="action">/g)).toHaveLength(engine.RULE_ACTIONS.length);
    for (const tag of engine.WRAP_TAGS) expect(page, tag).toContain(`<code>${tag}</code>`);
    expect(page).toContain('id="rules"');
  });

  it('lists every field of the config file, and no other', () => {
    const page = read('cli.html');
    const fields = new Set([...CONFIG_KEYS, ...TARGET_KEYS]);
    for (const field of fields) expect(page, field).toContain(`<td class="field"><code>${field}</code></td>`);
    const listed = new Set([...page.matchAll(/<td class="field"><code>(\w+)<\/code>/g)].map((m) => m[1]));
    expect([...listed].sort()).toEqual([...fields].sort());
  });

  it('describes every field of the JSON a config run prints', () => {
    const page = read('api.html');
    const file = fileURLToPath(new URL('../examples/shakedown.config.json', import.meta.url));
    const output = JSON.parse(command('--config', file, '--json').stdout);
    const names = fieldNames({ ...output, targets: output.targets.map((t: object) => ({ ...t, report: null })) });
    expect([...names].sort()).toEqual(['failed', 'failures', 'locator', 'locators', 'name', 'passed', 'reason', 'report', 'summary', 'target', 'targets']);
    const section = page.slice(page.indexOf('id="config-report"'));
    for (const name of names) expect(section, name).toContain(`<code>${name}</code>`);
  });

  it('shows the sample files as they are', () => {
    const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');
    const sample = (name: string) => readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8').trimEnd();
    expect(read('how-it-works.html')).toContain(escape(sample('rules.json')));
    expect(read('cli.html')).toContain(escape(sample('shakedown.config.json')));
  });

  it('lists every export of the module, with the real defaults', () => {
    const page = read('api.html');
    for (const name of Object.keys(engine)) expect(page, name).toMatch(new RegExp(`<code>(new )?${name}\\b`));
    expect(page).toContain(`<td><code>${engine.DEFAULT_RUNS}</code></td>`);
    expect(page).toContain(`<td><code>"${engine.DEFAULT_SEED}"</code></td>`);
    expect(page).toContain(`from 1 to ${engine.MAX_RUNS}`);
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

  it('has diagrams that open in draw.io and name every field of the data model', () => {
    const files = readdirSync(`${docs}diagrams`);
    expect(files).toHaveLength(4);
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    const diagram = (file: string) => new JSDOM(read(`diagrams/${file}`), { contentType: 'image/svg+xml' }).window.document.documentElement;
    for (const file of files) {
      const source = diagram(file).getAttribute('content') ?? '';
      const cells = new JSDOM(source, { contentType: 'text/xml' }).window.document.querySelectorAll('mxfile mxCell');
      expect(cells.length, file).toBeGreaterThan(10);
      expect(readme, file).toContain(`docs/diagrams/${file}`);
    }
    const words = new Set(diagram('data-model.drawio.svg').textContent?.match(/\w+/g));
    const example = fileURLToPath(new URL('../examples/shop-listing.html', import.meta.url));
    const report = JSON.parse(command(example, '-s', 'li:nth-child(2) button', '--runs', '2', '--json', '--trials').stdout);
    const shared: Record<keyof SharedTest, true> = { sample: true, html: true, target: true, seed: true, runs: true, testId: true, locators: true, rules: true, generate: true, off: true };
    for (const name of [...fieldNames(report), ...Object.keys(shared)]) expect(words, name).toContain(name);
  });

  it('links only to pages that exist and loads nothing from outside', () => {
    expect(pages.length).toBeGreaterThan(3);
    for (const file of pages) {
      // The canonical address is this page's own public address. It is checked above and loads nothing.
      const page = read(file).replace(/<link rel="canonical"[^>]*>/, '');
      for (const [, src] of page.matchAll(/<img[^>]+src="([^"]+)"/g)) expect(existsSync(docs + src), `${file} shows ${src}`).toBe(true);
      for (const [, href] of page.matchAll(/href="([^"#]+)(?:#[^"]*)?"/g)) {
        // The icon is an inline data: address, so it loads nothing.
        if (href === '../' || href?.startsWith('https://github.com/') || href?.startsWith('data:image/svg+xml,')) continue;
        expect(existsSync(docs + href), `${file} links to ${href}`).toBe(true);
      }
      expect(page, file).not.toMatch(/<script|<iframe| style="|<img[^>]+src="http|<link[^>]+href="http|@import|url\(/);
      expect(page, file).toContain("default-src 'none'");
    }
    for (const css of ['style.css', 'theme.css']) expect(read(css), css).not.toMatch(/@import|url\(/);
  });
});
