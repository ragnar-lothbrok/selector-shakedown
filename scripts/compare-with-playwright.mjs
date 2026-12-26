/*
 * Checks this project's locator matching against real Playwright.
 *
 *   npm run build
 *   npm install --no-save playwright-core
 *   node scripts/compare-with-playwright.mjs
 *
 * Needs Google Chrome. Every changed page is loaded in the browser, and both
 * sides must return the same elements for every locator.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { chromium } from 'playwright-core';
import { Resolver, replayTrial, shakedown } from '../dist/engine/index.js';

const example = (name) => readFileSync(new URL(`../examples/${name}.html`, import.meta.url), 'utf8');

const PAGES = [
  {
    name: 'shop-listing',
    html: example('shop-listing'),
    targets: ['li:nth-child(2) button', 'input', 'li:nth-child(3) h3'],
    locators: `getByRole('listitem').filter({ hasText: 'mug' })
      getByText('cup')
      getByRole('heading', { level: 3 })
      getByLabel('search')
      getByRole('navigation')
      getByRole('banner')
      getByRole('main')
      getByRole('search')
      getByRole('link', { name: /^b/i })
      locator('li').nth(1).getByRole('button')
      getByRole('list')
      getByRole('searchbox')`,
  },
  {
    name: 'product-page',
    html: example('product-page'),
    targets: ['#add-to-cart', 'select', 'h1', 'button[aria-label]'],
    locators: `getByRole('img')
      getByRole('region')
      getByRole('combobox', { name: 'Finish' })
      getByRole('spinbutton')
      getByLabel('Quantity')
      getByLabel('later')
      getByRole('group')
      getByText('Delivery details')
      getByText('Add')
      getByText('Add', { exact: true })
      getByRole('option')
      getByText('Brass')
      getByRole('paragraph')`,
  },
  {
    name: 'signup-form',
    html: example('signup-form'),
    targets: ['input[name=email]', 'button', 'input[value=weekly]'],
    locators: `getByRole('textbox')
      getByRole('radio', { name: 'Weekly' })
      getByRole('checkbox')
      getByLabel('Weekly')
      getByLabel('Newsletter')
      getByRole('group')
      getByRole('form')
      getByLabel('email')
      getByText('Email')
      getByText('Email', { exact: true })
      getByRole('combobox')
      getByRole('button', { name: 'sign up' })`,
  },
  {
    name: 'mixed elements',
    html: `<!doctype html><html><head><title>Mixed</title></head><body>
      <header>Top <a href="/x"><img src="data:," alt="Home"></a> <a>No link</a></header>
      <main><article><header>Inner top</header><p>One <strong>two</strong> <em>three</em> <code>four</code></p><footer>Inner foot</footer></article>
      <section aria-label="Named"><h2>Heading <span>part</span></h2></section><section><h3>Plain</h3></section>
      <form aria-label="Pay"><label>Password <input type="password"></label><input type="date" aria-label="Day"><input type="color" aria-label="Paint"><input type="month"><input type="range"><input type="file" aria-label="Upload"><input type="submit" value="Pay now"><input type="hidden" name="h">
        <input aria-labelledby="l1 l2"><span id="l1">First</span><span id="l2">Second</span><textarea title="Notes"></textarea></form>
      <button hidden>Hidden save</button><button style="visibility:hidden">Hidden save</button><div aria-hidden="true"><button>Hidden save</button></div>
      <button aria-label="Close dialog">x</button><button><svg width="9" height="9"><title>Icon</title></svg></button><div role="button" tabindex="0">Fake button</div>
      <table><caption>Prices</caption><thead><tr><th>Item</th><th>Cost</th></tr></thead><tbody><tr><td>Mug</td><td>4</td></tr><tr><th scope="row">Cup</th><td>5</td></tr></tbody></table>
      <ul role="presentation"><li>Loose</li></ul><blockquote>Quote</blockquote><hr><progress value="1" max="2"></progress><output>Out</output><details><summary>More</summary><p>Inside</p></details>
      <time>10:00</time><del>Old</del><ins>New</ins><dl><dt>Term</dt><dd>Meaning</dd></dl><img src="data:," alt=""><nav><menu><li>M</li></menu></nav></main>
      <aside>Side</aside><footer>Foot</footer></body></html>`,
    targets: ['[value="Pay now"]', 'div[role=button]'],
    locators: `${'alert article banner blockquote button caption cell checkbox code columnheader combobox complementary contentinfo definition deletion document emphasis form group heading img insertion link list listitem main navigation paragraph presentation progressbar region row rowgroup rowheader slider separator status strong table term textbox time'
      .split(' ').map((role) => `getByRole('${role}')`).join('\n')}
      getByRole('button', { name: 'save' })
      getByRole('button', { name: 'Icon' })
      getByRole('link', { name: 'Home' })
      getByRole('textbox', { name: 'First Second' })
      getByRole('textbox', { name: 'Notes' })
      getByRole('row', { name: 'Cup 5' })
      getByRole('heading', { name: 'heading part', exact: true })
      getByLabel('Second')
      getByLabel('Password')
      getByLabel('Named')
      getByText('Pay now')
      getByText('One two')
      getByText('One', { exact: true })
      getByText('Mixed')
      getByText('Hidden save')
      getByText(/^t(wo|hree)$/)`,
  },
];

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
let compared = 0;
const differences = new Map();

for (const { name, html, targets, locators } of PAGES) {
  for (const css of targets) {
    const doc = new JSDOM(html).window.document;
    const target = doc.querySelector(css);
    const report = shakedown(doc, target, { runs: 6, locators: locators.split('\n').map((line) => line.trim()) });
    for (const trial of report.trials) {
      const copy = replayTrial(doc, target, trial);
      copy.doc.querySelectorAll('*').forEach((el, i) => el.setAttribute('data-n', String(i)));
      const resolver = new Resolver(copy.doc);
      await page.setContent(`<!doctype html>${copy.doc.documentElement.outerHTML}`);
      for (const { text, locator } of [...report.tested, ...report.rejected]) {
        const ours = resolver.find(locator).map((el) => el.getAttribute('data-n')).join();
        const call = /^(getBy|locator\()/.test(text) ? text : `locator(${JSON.stringify(text.startsWith('/') ? `xpath=${text}` : `css=${text}`)})`;
        const theirs = await new Function('page', `return page.${call}`)(page)
          .evaluateAll((els) => els.map((el) => el.getAttribute('data-n')).join());
        compared++;
        if (ours !== theirs) {
          const key = `${name}: ${text}`;
          const entry = differences.get(key) ?? { times: 0, ours, theirs, after: trial.change };
          entry.times++;
          differences.set(key, entry);
        }
      }
    }
  }
}

const different = [...differences.values()].reduce((sum, d) => sum + d.times, 0);
console.log(`Chrome ${browser.version()}: ${compared} comparisons, ${different} different`);
for (const [key, d] of differences) console.log(`  ${key}  x${d.times}  ours [${d.ours}]  Playwright [${d.theirs}]  after "${d.after}"`);
await browser.close();
process.exitCode = different ? 1 : 0;
