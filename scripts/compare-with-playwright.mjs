/*
 * Checks this project's locator matching against real Playwright.
 *
 *   npm run compare
 *
 * Add part of a page name to run only that page.
 * Needs Google Chrome. Every changed page is loaded in the browser, and both
 * sides must return the same elements for every locator.
 */
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { chromium } from 'playwright-core';
import { Resolver, frameDocument, openPage, pageHtml, replayTrial, shakedown } from '../dist/engine/index.js';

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
  {
    name: 'help-desk',
    html: example('help-desk'),
    targets: ['ticket-card >> [data-testid="reply"]', 'iframe >>> button', 'iframe >>> input'],
    locators: `getByRole('button')
      getByRole('button', { name: 'Reply' })
      getByRole('heading', { name: 'Gate' })
      getByRole('article')
      getByRole('region').getByRole('button')
      getByRole('article').filter({ hasText: 'Reply' })
      getByText('Reply')
      getByText('Water')
      getByText('Gate key lost', { exact: true })
      getByText('Ticket')
      getByTestId('reply').nth(1)
      getByTestId('reply').first()
      locator('ticket-card').last().getByTestId('reply')
      locator('ticket-card').getByRole('button', { name: 'Close' })
      ticket-card button
      ticket-card > article
      section > ticket-card > article > div > button
      ticket-card:nth-child(2) button:first-child
      .card > .actions > button + button
      h2 ~ .actions button, h1
      article:last-child
      ticket-card p
      section button:not([data-testid])
      //button
      //article
      frameLocator('iframe').getByRole('button')
      frameLocator('iframe').getByLabel('Card')
      frameLocator('iframe').locator('p > input')
      frameLocator('[name="fee"]').getByText('Pay')
      frameLocator('iframe').locator('//form//button[1]')
      frameLocator('iframe').getByRole('form')
      locator('main').frameLocator('iframe').getByRole('textbox', { name: 'name' })
      locator('iframe').contentFrame().getByRole('button', { name: 'Cancel' })
      getByLabel('Card number')`,
  },
  {
    name: 'nested shadow roots and iframes',
    html: `<!doctype html><html><head><title>Nested</title></head><body>
      <x-tabs aria-label="Tabs"><template shadowrootmode="open"><nav aria-labelledby="t"><b id="t">Inner name</b><x-tab><template shadowrootmode="open"><a href="#"><slot></slot></a><footer>Tab foot</footer></template><slot name="first"></slot></x-tab></nav>
        <label for="q">Find it</label><input id="q"><input aria-labelledby="t"><header>Shadow head</header></template><span slot="first">First <em>tab</em></span><button>Not slotted</button></x-tabs>
      <b id="t">Outer name</b><input aria-labelledby="t" id="q"><label for="q">Outer field</label>
      <button><x-icon><template shadowrootmode="open"><span>Save</span> <slot>plain</slot></template></x-icon></button>
      <button><x-icon><template shadowrootmode="open"><span>Save</span> <slot>plain</slot></template>draft</x-icon></button>
      <div hidden><x-icon><template shadowrootmode="open"><button>Hidden</button></template></x-icon></div>
      <main><x-box><template shadowrootmode="open"><header>Inside main</header><ul><li>One</li><li>Two</li></ul><iframe srcdoc="<h1>Deep</h1><x-d><template shadowrootmode=open><button>Deep button</button></template></x-d>"></iframe></template></x-box></main>
      <iframe srcdoc="<p>second</p><iframe srcdoc='<i>third</i>'></iframe>"></iframe></body></html>`,
    targets: ['x-tabs >> input', 'x-box >> li', 'x-box >> iframe >>> h1'],
    locators: `getByRole('navigation')
      getByRole('navigation', { name: 'Inner name' })
      getByRole('link', { name: 'First tab' })
      getByRole('button')
      getByRole('button', { name: 'Save plain', exact: true })
      getByRole('button', { name: 'Save draft', exact: true })
      getByRole('button', { name: 'Hidden' })
      getByRole('textbox', { name: 'Find it' })
      getByRole('textbox', { name: 'Inner name' })
      getByRole('textbox', { name: 'Outer name' })
      getByLabel('Find it')
      getByLabel('name')
      getByLabel('Outer field')
      getByLabel('name').nth(1)
      locator('#t').first()
      locator('body, x-tabs').getByRole('textbox')
      locator('x-tabs, main').locator('header, li')
      getByRole('contentinfo')
      getByRole('banner')
      getByRole('listitem')
      getByText('Not slotted')
      getByText('First')
      getByText('Save')
      getByText('Inside')
      main li + li
      main > x-box > ul > li:nth-child(2)
      x-box li:last-child
      #t
      x-tabs #q
      body span
      locator('x-box').frameLocator('iframe').getByRole('button')
      locator('x-box').frameLocator('iframe').locator('x-d button')
      locator('body > iframe').contentFrame().frameLocator('iframe').getByText('third')`,
  },
];

/** "a >> b" looks for b in the shadow root of a, "a >>> b" in the document of the iframe a. */
function pick(doc, path) {
  let root = doc;
  for (const [, css, link] of path.matchAll(/(.+?)\s*(?:(>>>?)\s|$)/g)) {
    const el = root.querySelector(css);
    root = link === '>>' ? el.shadowRoot : link === '>>>' ? frameDocument(el) : el;
  }
  return root;
}
const parse = (html) => new JSDOM(html).window.document;

/** Numbers every element, also inside shadow roots and iframes, so that both sides can name what they found. */
function number(doc, next = { n: 0 }) {
  const roots = [doc];
  for (const root of roots) {
    root.querySelectorAll('*').forEach((el) => {
      el.setAttribute('data-n', String(next.n++));
      if (el.shadowRoot) roots.push(el.shadowRoot);
      const inner = frameDocument(el);
      if (inner) number(inner, next);
    });
  }
}

const browser = await chromium.launch({ channel: 'chrome' });
let compared = 0;
const differences = new Map();

async function comparePage({ name, html, targets, locators }) {
  const page = await browser.newPage();
  for (const css of targets) {
    const doc = openPage(parse(html), parse);
    const target = pick(doc, css);
    const report = shakedown(doc, target, { runs: 6, locators: locators.split('\n').map((line) => line.trim()) });
    for (const trial of report.trials) {
      const copy = replayTrial(doc, target, trial);
      number(copy.doc);
      const resolver = new Resolver(copy.doc);
      await page.setContent(pageHtml(copy.doc));
      for (const { text, locator } of [...report.tested, ...report.rejected]) {
        const { found, frames } = resolver.resolve(locator);
        const ours = frames ? 'several iframes' : found.map((el) => el.getAttribute('data-n')).join();
        const call = /^(getBy|locator\(|frameLocator\()/.test(text) ? text : `locator(${JSON.stringify(text.startsWith('/') ? `xpath=${text}` : `css=${text}`)})`;
        const theirLocator = new Function('page', `return page.${call}`)(page);
        // count() first: evaluateAll would wait for an iframe that a change has made unreachable.
        const theirs = await theirLocator.count().then((n) => (n ? theirLocator : null))
          .then((some) => some?.evaluateAll((els) => els.map((el) => el.getAttribute('data-n')).join()) ?? '')
          .catch((error) => (/strict mode violation/.test(error.message) ? 'several iframes' : Promise.reject(error)));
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

const wanted = process.argv[2] ?? '';
await Promise.all(PAGES.filter(({ name }) => name.includes(wanted)).map(comparePage));

const different = [...differences.values()].reduce((sum, d) => sum + d.times, 0);
console.log(`Chrome ${browser.version()}: ${compared} comparisons, ${different} different`);
for (const [key, d] of differences) console.log(`  ${key}  x${d.times}  ours [${d.ours}]  Playwright [${d.theirs}]  after "${d.after}"`);
await browser.close();
process.exitCode = different ? 1 : 0;
