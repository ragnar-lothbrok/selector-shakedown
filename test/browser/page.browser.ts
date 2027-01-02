import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Resolver, exportSnippets, openPage, parseLocator, shakedown } from '../../src/engine/index.js';

/*
 * Uses the built page the way a person would, in real Chrome. Every test also
 * fails if the page logs an error or contacts any address but its own.
 */

const root = fileURLToPath(new URL('../..', import.meta.url));
const TYPES: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const MINE = '<main><h1>Garden club</h1><ul><li data-testid="row">Seed tray <button data-testid="buy">Buy</button></li><li data-testid="row">Trowel <button data-testid="sell">Sell</button></li></ul><script>window.ran = 1</script></main>';
const RULES = '[{ "id": "test-id-renamed", "label": "Test ids move", "steps": [{ "action": "rename-attribute", "from": "data-testid", "to": "data-qa" }] }]';

let folder: string;
let server: Server;
let base: string;
let browser: Browser;
let context: BrowserContext;
let page: Page;
let problems: string[];

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'shakedown-site-'));
  const site = join(folder, 'site');
  await build({ root: join(root, 'web'), configFile: join(root, 'web/vite.config.ts'), logLevel: 'error', build: { outDir: site } });
  server = createServer((request, response) => {
    let file = join(site, decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname));
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return void response.writeHead(404).end();
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'text/plain' }).end(readFileSync(file));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  browser = await chromium.launch({ channel: 'chrome' });
});
afterAll(async () => {
  await browser?.close();
  await new Promise((done) => (server ? server.close(done) : done(null)));
  rmSync(folder, { recursive: true, force: true });
});

function watch(opened: Page) {
  opened.on('console', (message) => message.type() === 'error' && problems.push(message.text()));
  opened.on('pageerror', (error) => problems.push(String(error)));
  opened.on('request', (request) => !request.url().startsWith(base) && !/^(data|about|blob):/.test(request.url()) && problems.push(`contacted ${request.url()}`));
}
beforeEach(async () => {
  problems = [];
  context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  context.setDefaultTimeout(20_000);
  page = await context.newPage();
  watch(page);
});
afterEach(async () => {
  await context.close();
  expect(problems).toEqual([]);
});

const results = (on = page) => on.getByRole('heading', { name: /^Use this/ }).waitFor();
const preview = (on = page) => on.frameLocator('#preview');
async function open(path = '') {
  await page.goto(base + path);
  await results();
}
async function paste(html: string) {
  await page.getByRole('button', { name: 'Paste HTML' }).click();
  await page.getByLabel('Your HTML').fill(html);
  await page.getByRole('button', { name: 'Load page' }).click();
}
const again = () => page.getByRole('button', { name: 'Run again' }).click();
const row = (locator: string) => page.locator('.locators > li').filter({ hasText: locator });

describe('choosing a page and a target', () => {
  it('starts with a sample and its results', async () => {
    await open();
    await preview().getByRole('heading', { name: 'Speckled mug' }).waitFor();
    expect(await page.locator('.locators > li').count()).toBeGreaterThan(1);
  });
  it('tests the element that is clicked in the preview', async () => {
    await open();
    await preview().getByRole('heading', { name: 'Speckled mug' }).click();
    await row("getByRole('heading', { name: 'Speckled mug' })").first().waitFor();
    expect(await page.locator('#crumbs [aria-pressed="true"]').textContent()).toBe('h3');
  });
  it('takes pasted HTML, removes scripts and says so', async () => {
    await open();
    await paste(MINE);
    await preview().getByRole('button', { name: 'Buy' }).click();
    await results();
    expect(await page.locator('#page-note').textContent()).toContain('<script>');
    expect(await page.evaluate(() => 'ran' in window)).toBe(false);
  });
  it('finds the target from a typed locator, and explains one that matches several', async () => {
    await open();
    await page.getByLabel('Or find the target with a locator').fill('.btn');
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await page.getByText('That locator matches 4 elements').waitFor();
    await page.getByLabel('Or find the target with a locator').fill('li:nth-child(3) h3');
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await row('Tall latte cup').first().waitFor();
  });
  it('opens an HTML file and refuses another kind', async () => {
    writeFileSync(join(folder, 'mine.html'), MINE);
    writeFileSync(join(folder, 'photo.png'), 'x');
    await open();
    const choose = async (name: string) => {
      const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open file' }).click()]);
      await chooser.setFiles(join(folder, name));
    };
    await choose('mine.html');
    await preview().getByRole('heading', { name: 'Garden club' }).waitFor();
    await choose('photo.png');
    await page.getByText('photo.png does not look like an HTML file').waitFor();
    expect(await preview().getByRole('heading', { name: 'Garden club' }).isVisible()).toBe(true);
  });
  it('loads a file dropped on the page or on the preview', async () => {
    await open();
    for (const [where, title] of [['page', 'Dropped one'], ['preview', 'Dropped two']] as const) {
      const prevented = await page.evaluate(([place, heading]) => {
        const data = new DataTransfer();
        data.items.add(new File([`<main><h1>${heading}</h1></main>`], 'a.html', { type: 'text/html' }));
        const spot = place === 'page' ? document.body : (document.getElementById('preview') as HTMLIFrameElement).contentDocument!.body;
        return ['dragover', 'drop'].map((type) => !spot.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true })));
      }, [where, title] as const);
      expect(prevented).toEqual([true, true]); // or the browser would leave the tool and show the file
      await preview().getByRole('heading', { name: title }).waitFor();
    }
  });
});

describe('shadow DOM and iframes', () => {
  const NESTED = `<main><h1>Nested</h1><x-card><template shadowrootmode="open"><style>button { color: green }</style><button data-testid="in-shadow" onclick="window.top.ran = 1">In shadow</button><script>window.top.ran = 2</script></template><p>light</p></x-card>
    <iframe title="Inner" srcdoc="<style>p { color: green }</style><p>Framed</p><script>window.top.ran = 3</script><img src='data:,' onerror='window.top.ran = 4'><a href='https://example.com/'>Out</a><button>In frame</button><iframe srcdoc='<b onclick=1>Deep</b><script>window.top.ran = 5</script>'></iframe>"></iframe>
    <iframe title="Elsewhere" src="https://example.com/"></iframe></main>`;

  it('shows the sample with both, and tests the button in the web component', async () => {
    await open();
    await page.getByRole('button', { name: 'Shadow DOM and iframe' }).click();
    await preview().getByRole('button', { name: 'Reply' }).first().waitFor();
    await preview().frameLocator('iframe').getByRole('button', { name: 'Pay plot fee' }).waitFor();
    await row("locator('ticket-card').filter(").first().waitFor();
    expect(await preview().locator('ticket-card').nth(1).locator('button[data-shakedown-mark="target"]').count()).toBe(1);
    expect(await preview().locator('ticket-card article').first().evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px');
    expect(await page.locator('#page-note').textContent()).toBe('');
  });
  it('tests what is clicked in a shadow root or an iframe', async () => {
    await open();
    await paste(NESTED);
    await preview().getByRole('button', { name: 'In shadow' }).click();
    await row("getByTestId('in-shadow')").first().waitFor();
    expect(await page.locator('#crumbs').innerText()).toMatch(/main\s*x-card\s*button/);
    await preview().frameLocator('[title="Inner"]').getByRole('button', { name: 'In frame' }).click();
    await row("frameLocator('iframe[title=\"Inner\"]')").first().waitFor();
    await preview().frameLocator('[title="Inner"]').frameLocator('iframe').getByText('Deep').click();
    await row(".frameLocator('iframe').getByText('Deep')").first().waitFor();
  });
  it('cleans every level, follows no link and loads nothing', async () => {
    await open();
    await paste(NESTED);
    await preview().frameLocator('[title="Inner"]').getByText('Framed').waitFor();
    expect(await page.locator('#page-note').textContent()).toMatch(/Removed for safety: .*<script>.*One iframe is empty here/);
    await preview().frameLocator('[title="Inner"]').getByRole('link', { name: 'Out' }).click();
    await preview().frameLocator('[title="Inner"]').getByText('Framed').waitFor();
    for (const frame of page.frames()) {
      expect(await frame.evaluate(() => [document.scripts.length, document.querySelectorAll('[onclick], [onerror]').length]).catch(() => [0, 0])).toEqual(frame === page.mainFrame() ? expect.anything() : [0, 0]);
    }
    expect(await page.evaluate(() => 'ran' in window)).toBe(false);
  });
  it('opens a changed page with the target marked inside', async () => {
    await open();
    await paste(NESTED);
    await preview().frameLocator('[title="Inner"]').getByRole('button', { name: 'In frame' }).click();
    await results();
    const first = page.locator('.locators > li').last();
    await first.locator('summary').click();
    await first.getByRole('button', { name: 'See page' }).first().click();
    await page.frameLocator('#replay-frame').frameLocator('[title], iframe').first().locator('[data-shakedown-mark="target"]').waitFor();
  });
  it('has a script that saves a page with its shadow roots and iframes', async () => {
    const html = readFileSync(join(root, 'examples/help-desk.html'), 'utf8');
    await page.setContent(html);
    await page.addScriptTag({ path: join(root, 'docs/save-page.js') });
    await page.frameLocator('iframe').getByRole('button').first().waitFor();
    const saved = await page.evaluate(() => (window as any).savePage() as string);
    expect(await page.locator('iframe').count()).toBe(1);
    const parse = (text: string) => new JSDOM(text).window.document;
    const doc = openPage(parse(saved), parse);
    const find = (locator: string) => new Resolver(doc).find(parseLocator(locator)).length;
    expect([find("getByTestId('reply')"), find("frameLocator('iframe').getByLabel('Card number')")]).toEqual([2, 1]);
  });
  it('carries a target inside a shadow root in a link', async () => {
    await open();
    await paste(NESTED);
    await preview().getByRole('button', { name: 'In shadow' }).click();
    await results();
    await page.getByRole('button', { name: 'Copy link to this test' }).click();
    await page.getByText(/^Link copied/).waitFor();
    await page.goto('about:blank');
    await page.goto(await context.newPage().then(async (other) => { await other.goto(base); await other.bringToFront(); return other.evaluate(() => navigator.clipboard.readText()); }));
    await row("getByTestId('in-shadow')").first().waitFor();
  });
});

describe('settings', () => {
  beforeEach(async () => {
    await open();
    await page.getByLabel('Runs per change').fill('5');
  });

  it('tests only your own locators when asked', async () => {
    await page.getByLabel('Test only my own locators').check();
    await again();
    await page.getByText('Add a locator of your own, or switch off').waitFor();
    await page.getByLabel('Your own locators, one per line').fill('li:nth-child(2) button');
    await again();
    await row('li:nth-child(2) button').waitFor();
    expect(await page.locator('.locators > li').count()).toBe(1);
  });
  it('leaves out kinds of change that are switched off', async () => {
    expect(await page.locator('#changes-count').textContent()).toBe('9 of 9 are on');
    const boxes = page.locator('#changes input');
    for (let i = 0; i < 9; i++) if (i !== 4) await boxes.nth(i).uncheck();
    expect(await page.locator('#changes-count').textContent()).toBe('1 of 9 are on');
    await again();
    await page.getByText(/^5 of 5/).first().waitFor();
    await boxes.nth(4).uncheck();
    await again();
    await page.getByText('Every kind of change is switched off').waitFor();
  });
  it('tests your own change rules and shows the changed page', async () => {
    await page.getByRole('button', { name: 'Product page' }).click();
    await results();
    await page.getByText('Your own change rules').click();
    await page.getByLabel('Rules as JSON').fill(RULES);
    await page.getByLabel('Your own locators, one per line').fill("getByTestId('add-to-cart')");
    await again();
    const mine = row("getByTestId('add-to-cart')").filter({ hasText: 'yours' });
    await mine.waitFor();
    await mine.locator('summary').click();
    await mine.locator('table').waitFor(); // filled in just after the row opens
    expect(await mine.locator('tr', { hasText: 'Test ids move' }).locator('td').allTextContents()).toEqual(['R1 Test ids move', '0', '5', '0', '0']);
    const more = mine.getByRole('button', { name: /^Show \d+ more/ });
    if (await more.count()) await more.click();
    await mine.locator('.failures li').filter({ hasText: /^Found nothingdata-testid renamed to data-qa on \d+ elements?See page$/ }).first().getByRole('button', { name: 'See page' }).click();
    await page.frameLocator('#replay-frame').locator('[data-qa="add-to-cart"][data-shakedown-mark="target"]').waitFor();
    await page.getByRole('button', { name: 'Close' }).click();
    await page.getByLabel('Rules as JSON').fill('[{ nope');
    await again();
    await page.getByText('Your change rules: not valid JSON').waitFor();
  });
  it('refuses a number of runs out of range', async () => {
    await page.getByLabel('Runs per change').fill('1001');
    await page.evaluate(() => ((document.getElementById('options') as HTMLFormElement).noValidate = true));
    await again();
    await page.getByText('Runs per change must be from 1 to 1000').waitFor();
  });
});

describe('link to a test', () => {
  it('reopens the same page, settings and results, and leaves no trace', async () => {
    await open();
    await paste(MINE);
    await preview().getByRole('button', { name: 'Buy' }).click();
    await page.getByLabel('Seed').fill('link seed');
    await page.getByLabel('Runs per change').fill('7');
    await page.getByLabel('Your own locators, one per line').fill("getByTestId('buy')");
    await page.getByLabel('Test only my own locators').check();
    await page.getByText('Your own change rules').click();
    await page.getByLabel('Rules as JSON').fill(RULES);
    await page.locator('#changes input[value="wrap"]').uncheck();
    await page.getByRole('button', { name: 'Run again' }).click();
    await row("getByTestId('buy')").waitFor();
    const before = await page.locator('#output').innerText();
    await page.getByRole('button', { name: 'Copy link to this test' }).click();
    await page.getByText(/^Link copied/).waitFor();
    const link = await page.evaluate(() => navigator.clipboard.readText());
    expect(page.url()).toBe(base);

    const other = await context.newPage();
    watch(other);
    await other.goto(link);
    await other.locator('.locators > li').first().waitFor();
    expect(await other.locator('#output').innerText()).toBe(before);
    expect(await other.getByLabel('Test only my own locators').isChecked()).toBe(true);
    expect(await other.locator('#changes-count').textContent()).toBe('8 of 9 are on');
    expect(other.url()).toBe(base);
    expect(await other.evaluate(() => localStorage.length + sessionStorage.length + document.cookie.length)).toBe(0);
  });
  it('explains a damaged link and still works', async () => {
    await open('#s=abc');
    await page.getByText('This link is damaged.').waitFor();
    expect(page.url()).toBe(base);
  });
});

describe('the shake table', () => {
  const fill = (change: string, outcome: string) => page.locator(`.actuator[data-change="${change}"] .gauge .${outcome}`).count();

  it('shows the recommended locator on the gauges, then the one that is opened', async () => {
    await open();
    await page.getByRole('heading', { name: /^Use this/ }).waitFor();
    expect(await fill('reorder-siblings', 'survived')).toBe(1);
    expect(await fill('reorder-siblings', 'wrong')).toBe(0);
    await page.getByLabel('Your own locators, one per line').fill('li:nth-child(2) button');
    await again();
    await row('li:nth-child(2) button').locator('summary').click();
    await expect.poll(() => fill('reorder-siblings', 'wrong')).toBe(1);
    expect(await page.locator('#gauge-note').textContent()).toContain('li:nth-child(2) button');
    expect(await page.locator('.running, .pushing').count()).toBe(0);
  });
  it('empties the gauges when the page is replaced', async () => {
    await open();
    await page.getByRole('heading', { name: /^Use this/ }).waitFor();
    await page.getByRole('button', { name: 'Paste HTML' }).click();
    await page.getByLabel('Your HTML').fill(MINE);
    await page.getByRole('button', { name: 'Load page' }).click();
    await expect.poll(() => page.locator('.actuator .gauge i').count()).toBe(0);
  });
});

describe('colours', () => {
  const paper = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  it('follow the system, and can be switched by hand without storing anything', async () => {
    for (const path of ['', 'docs/index.html']) {
      await page.emulateMedia({ colorScheme: 'light' });
      await page.goto(base + path);
      const light = await paper();
      await page.emulateMedia({ colorScheme: 'dark' });
      const dark = await paper();
      expect(dark).not.toBe(light);
      await page.locator('label', { hasText: 'Light' }).click();
      expect(await paper()).toBe(light);
      await page.emulateMedia({ colorScheme: 'light' });
      await page.locator('label', { hasText: 'Dark' }).click();
      expect(await paper()).toBe(dark);
    }
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length + document.cookie.length)).toBe(0);
  });
  it('keep text readable in both themes', async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' }); // measure the settled colours, not a fade
      await open();
      await page.getByRole('heading', { name: /^Use this/ }).waitFor();
      const faint = await page.evaluate(() => {
        const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
        const rgba = (color: string) => { pen.clearRect(0, 0, 1, 1); pen.fillStyle = color; pen.fillRect(0, 0, 1, 1); return [...pen.getImageData(0, 0, 1, 1).data]; };
        const light = (color: number[]) => {
          const [r, g, b] = color.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        };
        return Array.from(document.querySelectorAll<HTMLElement>('body *')).filter((el) => {
          if (!el.checkVisibility() || el.closest('.sr') || !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.nodeValue!.trim())) return false;
          let under: HTMLElement | null = el;
          while (under && rgba(getComputedStyle(under).backgroundColor)[3]! < 255) under = under.parentElement;
          const [high, low] = [light(rgba(getComputedStyle(el).color)), light(rgba(getComputedStyle(under ?? el).backgroundColor))].sort((a, b) => b - a);
          return (high! + 0.05) / (low! + 0.05) < (parseFloat(getComputedStyle(el).fontSize) >= 24 ? 3 : 4.5);
        }).map((el) => `${el.tagName} ${el.textContent!.trim().slice(0, 30)}`);
      });
      expect(faint, colorScheme).toEqual([]);
    }
  });
});

describe('layout', () => {
  it('fits a phone, the tool and every documentation page', async () => {
    await page.setViewportSize({ width: 360, height: 780 });
    await open();
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(await overflow()).toBeLessThanOrEqual(0);
    for (const name of ['index', 'how-it-works', 'cli', 'api']) {
      await page.goto(`${base}docs/${name}.html`);
      expect(await overflow(), name).toBeLessThanOrEqual(0);
      const broken = await page.evaluate(() => Array.from(document.images).filter((image) => !image.complete || image.naturalWidth === 0).map((image) => image.src));
      expect(broken, name).toEqual([]);
    }
  });
});

describe('snippets find the target when they are really run', () => {
  const samples: Array<[string, string]> = [
    ['shop-listing', 'li:nth-child(2) button'], ['product-page', '#add-to-cart'], ['product-page', 'select'], ['signup-form', 'input[name="email"]'],
  ];
  for (const [name, css] of samples) {
    it(`${css} in ${name}`, async () => {
      const html = readFileSync(join(root, `examples/${name}.html`), 'utf8');
      const doc = new JSDOM(html).window.document;
      const report = shakedown(doc, doc.querySelector(css)!, { runs: 5 });
      const snippets = exportSnippets(report.recommendation!);
      await page.setContent(html);
      await page.evaluate((target) => ((window as any).wanted = document.querySelector(target)), css);
      const found = await new Function('page', `return (async () => { ${snippets.playwright}; return target; })()`)(page);
      expect(await found.evaluate((el: Element) => el === (window as any).wanted)).toBe(true);
      const plain = await page.evaluate((code) => {
        if (!code.includes('const target')) return 'none'; // role and text locators have no plain equivalent
        return new Function(`${code}; return target === window.wanted`)() as boolean;
      }, snippets.javascript);
      expect([true, 'none']).toContain(plain);
    });
  }
});
