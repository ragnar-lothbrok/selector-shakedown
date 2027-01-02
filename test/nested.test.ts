import { describe, expect, it } from 'vitest';
import {
  Resolver, exportSnippets, formatLocator, frameDocument, pageHtml, parseLocator, parseRules, replayTrial, shakedown,
} from '../src/engine/index.js';
import { splitSelector } from '../src/engine/css.js';
import { chainOf, elementAt, pathTo } from '../src/engine/dom.js';
import { cloneAcross, containsAcross, queryEverywhere } from '../src/engine/tree.js';
import { applyMany, example, find, one, page } from './helpers.js';

const CARD = (n: number, title: string) => `<my-card class="c${n}"><template shadowrootmode="open"><h2 id="title"><slot name="title">No title</slot></h2><div class="row"><button class="go css-1a2b3c" data-testid="go">Go</button></div></template><b slot="title">${title}</b></my-card>`;
const SHADOW = `<main>${CARD(1, 'First')}${CARD(2, 'Second')}</main>`;
const FRAME = '<h1>Shop</h1><iframe title="Pay" srcdoc="<form><label>Card <input name=card></label><button>Pay now</button></form>"></iframe>';

/** The button in the shadow root of the second card. */
const inShadow = (doc: Document) => one(doc, '.c2').shadowRoot!.querySelector('button')!;
const inFrame = (doc: Document, css = 'button') => one(frameDocument(one(doc, 'iframe'))!, css);

describe('opening a page with pages inside', () => {
  it('turns shadow root templates and srcdoc into the real thing', () => {
    const doc = page(SHADOW + FRAME);
    expect(doc.querySelectorAll('template')).toHaveLength(0);
    expect(inShadow(doc).textContent).toBe('Go');
    expect(inFrame(doc).textContent).toBe('Pay now');
  });
  it('drops closed shadow roots and leaves templates it cannot use', () => {
    const doc = page('<x-a><template shadowrootmode="closed"><i>secret</i></template><b>light</b></x-a><ul><template shadowrootmode="open"><li>no</li></template></ul>');
    expect(one(doc, 'x-a').shadowRoot).toBeNull();
    expect(one(doc, 'x-a').innerHTML).toBe('<b>light</b>');
    expect(doc.querySelectorAll('ul > template')).toHaveLength(1);
    expect(find(doc, "getByText('secret')")).toHaveLength(0);
  });
  it('writes the page back as one HTML text that opens the same', () => {
    const doc = example('help-desk');
    const again = page(pageHtml(doc));
    expect(pageHtml(again)).toBe(pageHtml(doc));
    expect(one(again, 'ticket-card').shadowRoot!.innerHTML).toBe(one(doc, 'ticket-card').shadowRoot!.innerHTML);
    expect(inFrame(again).textContent).toBe('Pay plot fee');
  });
  it('copies shadow roots and iframes, without sharing them', () => {
    const doc = page(SHADOW + FRAME);
    const copy = cloneAcross(doc);
    inShadow(copy).remove();
    inFrame(copy).remove();
    expect(inShadow(doc).isConnected && inFrame(doc).isConnected).toBe(true);
  });
  it('keeps the position of an element as numbers, also inside', () => {
    const doc = page(SHADOW + FRAME);
    for (const el of [inShadow(doc), inFrame(doc), one(doc, '.c2'), one(doc, 'iframe')]) {
      expect(elementAt(cloneAcross(doc), pathTo(el))!.outerHTML).toBe(el.outerHTML);
      expect(elementAt(doc, pathTo(el))).toBe(el);
      expect(containsAcross(doc, el)).toBe(true);
    }
    expect(elementAt(doc, [-1, 0])).toBeNull();
    expect(elementAt(doc, [-2])).toBeNull();
    expect(chainOf(inFrame(doc)).map((el) => el.localName)).toEqual(['button', 'form', 'iframe']);
    expect(chainOf(inShadow(doc)).map((el) => el.localName)).toEqual(['button', 'div', 'my-card', 'main']);
  });
});

describe('locators in shadow roots', () => {
  const count = (locator: string, html = SHADOW) => find(page(html), locator).length;
  it('crosses into shadow roots with CSS, one step at a time', () => {
    expect(count('my-card button')).toBe(2);
    expect(count('main > my-card > div > button')).toBe(2);
    expect(count('.c2 button')).toBe(1);
    expect(count('main > button')).toBe(0);
    expect(count('h2 + div > .go, h2 ~ .row')).toBe(4);
    expect(count('.row:nth-child(2) button:last-child')).toBe(2);
  });
  it('does not cross with XPath, and does not look into iframes unasked', () => {
    expect(count('//button')).toBe(0);
    expect(count('button', FRAME)).toBe(0);
    expect(count("getByText('Pay now')", FRAME)).toBe(0);
  });
  it('reads names through slots, and hides what no slot shows', () => {
    expect(count("getByRole('heading', { name: 'Second' })")).toBe(1);
    expect(count("getByRole('button')", `${CARD(1, 'A')}<my-card><template shadowrootmode="open"><p>x</p></template><button>Lost</button></my-card>`)).toBe(1);
  });
  it('keeps ids inside their own root', () => {
    const html = '<b id="t">Outer</b><x-a><template shadowrootmode="open"><b id="t">Inner</b><input aria-labelledby="t"></template></x-a><input aria-labelledby="t">';
    expect(count("getByRole('textbox', { name: 'Inner' })", html)).toBe(1);
    expect(count("getByLabel('Outer')", html)).toBe(1);
    const nav = '<b id="t">Outer</b><x-a><template shadowrootmode="open"><b id="t">Inner</b><nav aria-labelledby="t">x</nav></template></x-a>';
    expect(count("getByRole('navigation', { name: 'Inner' })", nav)).toBe(1);
  });
  it('splits selectors without breaking brackets, quotes and escapes', () => {
    const parts = (css: string) => splitSelector(css).map((list) => list.map(({ link, css: part }) => `${link}${part}`));
    expect(parts('a>b  c , d~e+ f')).toEqual([['a', '>b', ' c'], ['d', '~e', '+f']]);
    expect(parts('a[title="x > y, z"] :is(b, c > d)')).toEqual([['a[title="x > y, z"]', ' :is(b, c > d)']]);
    expect(parts('#\\31 23 .a\\,b')).toEqual([['#\\31 23', ' .a\\,b']]);
  });
  it('still reports a broken selector', () => {
    expect(() => find(page(SHADOW), 'my-card >> [')).toThrow();
  });
});

describe('locators in iframes', () => {
  it.each(["frameLocator('iframe').getByRole('button')", "locator('iframe').contentFrame().locator('button')", "page.frameLocator('[title=\"Pay\"]').getByText('Pay now')"])('%s', (text) => {
    const doc = page(FRAME);
    expect(find(doc, text)).toEqual([inFrame(doc)]);
  });
  it('writes frame locators in one way', () => {
    expect(formatLocator(parseLocator("locator('iframe').contentFrame().getByRole('button')"))).toBe("frameLocator('iframe').getByRole('button')");
    expect(formatLocator(parseLocator("getByTestId('pay').contentFrame().locator('b')"))).toBe("getByTestId('pay').contentFrame().locator('b')");
  });
  it('asks what to look for inside the frame', () => {
    expect(() => parseLocator("frameLocator('iframe')")).toThrow('inside the frame');
  });
  it('counts several matching iframes as ambiguous, even if only one holds the element', () => {
    const doc = page(`${FRAME}<iframe srcdoc="<p>ad</p>"></iframe>`);
    const report = shakedown(doc, inFrame(doc), { runs: 1, generate: false, locators: ["frameLocator('iframe').getByRole('button')"] });
    expect(report.rejected[0]!.baseline).toMatchObject({ outcome: 'ambiguous', matches: 2, found: '2 iframes' });
  });
});

describe('a whole run', () => {
  it('suggests and scores locators for a target in a shadow root', () => {
    const doc = page(SHADOW);
    const report = shakedown(doc, inShadow(doc), { runs: 10 });
    expect(report).toMatchObject({ targetFrames: 0, targetInShadow: true });
    expect(report.tested.map((r) => r.text)).toEqual(expect.arrayContaining(['.c2 [data-testid="go"]', "locator('my-card').filter({ hasText: 'Second' }).getByRole('button', { name: 'Go' })"]));
    expect([...report.tested, ...report.rejected].some((r) => r.text.startsWith('/'))).toBe(false);
    expect(report.tested.every((r) => r.survived + r.missing + r.wrong + r.ambiguous === r.trials)).toBe(true);
    expect(report.tested.some((r) => r.survived < r.trials)).toBe(true);
  });
  it('suggests and scores locators for a target in an iframe', () => {
    const doc = page(FRAME);
    const report = shakedown(doc, inFrame(doc), { runs: 10 });
    expect(report).toMatchObject({ targetFrames: 1, targetInShadow: false });
    expect(report.tested.every((r) => r.text.startsWith('frameLocator('))).toBe(true);
    expect(report.tested.map((r) => r.text)).toContain("frameLocator('iframe[title=\"Pay\"]').getByRole('button', { name: 'Pay now' })");
    expect(new Set(report.tested.map((r) => r.text.split(').')[0])).size).toBeGreaterThan(1);
  });
  it('gives the same report twice and can rebuild each changed page', () => {
    const doc = example('help-desk');
    const target = one(doc, 'ticket-card').shadowRoot!.querySelector('button')!;
    const report = shakedown(doc, target, { runs: 4 });
    expect(shakedown(doc, target, { runs: 4 })).toEqual(report);
    const copy = replayTrial(doc, target, report.trials[0]!);
    expect(copy.change).toBe(report.trials[0]!.change);
    expect(containsAcross(copy.doc, copy.target)).toBe(true);
  });
  it('never loses the target, whatever changes', () => {
    for (const id of ['rehash-classes', 'rename-names', 'wrap', 'reorder-siblings', 'insert-sibling', 'edit-text', 'remove-attribute', 'combined']) {
      for (const { doc, target } of applyMany(id, SHADOW, '.c2', 15)) expect(containsAcross(doc, target), id).toBe(true);
    }
  });
  it('changes things inside shadow roots and iframes', () => {
    const doc = page(SHADOW + FRAME.replace('<button>', '<button class=css-9z8y7x>'));
    const report = shakedown(doc, inFrame(doc), { runs: 5, mutations: ['rehash-classes'] });
    const { doc: changed } = replayTrial(doc, inFrame(doc), report.trials[0]!);
    expect(queryEverywhere(changed, '.css-1a2b3c, .css-9z8y7x')).toHaveLength(0);
  });
  it('moves the slot name to a wrapper, so that wrapped content stays visible', () => {
    const [rule] = parseRules([{ id: 'box', steps: [{ action: 'wrap', where: 'b' }] }]);
    const doc = page(SHADOW);
    rule!.apply({ doc, target: inShadow(doc), rng: null as never });
    expect(one(doc, '.c1 > div').getAttribute('slot')).toBe('title');
    expect(new Resolver(doc).name(one(doc, '.c1').shadowRoot!.querySelector('h2')!)).toBe('First');
  });
  it('applies your own rules inside', () => {
    const rules = parseRules([{ id: 'qa', steps: [{ action: 'rename-attribute', from: 'data-testid', to: 'data-qa', where: 'my-card button' }, { action: 'replace-text', from: 'Pay', to: 'Order' }] }]);
    const doc = page(SHADOW + FRAME);
    rules[0]!.apply({ doc, target: inShadow(doc), rng: null as never });
    expect(inShadow(doc).getAttribute('data-qa')).toBe('go');
    expect(inFrame(doc).textContent).toBe('Order now');
  });
  it('does not remove an iframe or a host that holds the target', () => {
    const [rule] = parseRules([{ id: 'gone', steps: [{ action: 'remove-element', where: 'iframe, h1' }] }]);
    const doc = page(FRAME);
    expect(rule!.apply({ doc, target: inFrame(doc), rng: null as never })).toBe('1 element removed');
  });
});

describe('snippets', () => {
  const snippets = (html: string, pick: (doc: Document) => Element, locator: string) => {
    const doc = page(html);
    const report = shakedown(doc, pick(doc), { runs: 2, generate: false, locators: [locator] });
    return { doc, ...exportSnippets(report.recommendation!, { shadow: report.targetInShadow }) };
  };
  const run = (doc: Document, code: string) => new Function('document', `${code}; return target`)(doc) as Element | null;

  it('reaches a target in a shadow root', () => {
    const { doc, playwright, cypress, javascript } = snippets(SHADOW, inShadow, '.c2 .go');
    expect(playwright).toBe("const target = page.locator('.c2 .go');\n");
    expect(cypress).toContain("cy.get('.c2', { includeShadowDom: true }).find('.go', { includeShadowDom: true })");
    expect(run(doc, javascript)).toBe(inShadow(doc));
  });
  it('writes text for Cypress so that it means the same as in Playwright', () => {
    const html = '<title>Add to cart</title><div><button>Add <b>to</b> cart</button></div>';
    const { doc, cypress } = snippets(html, (page) => one(page, 'button'), "getByText('Add to cart')");
    const holds = new Function(`${/const holds[^]*?;\n/.exec(cypress)![0]} return holds`)() as (text: RegExp) => (_: string, el: Element) => boolean;
    expect([...doc.body.querySelectorAll('*')].filter((el) => holds(/Add\s+to\s+cart/i)('', el))).toEqual([one(doc, 'button')]);
    expect(cypress).toContain("cy.findByText(holds(/Add\\s+to\\s+cart/i), { ignore: 'head *, script, style' })");
  });
  it('falls back to the next best locator where the recommended one cannot be written', () => {
    const doc = page(SHADOW);
    const report = shakedown(doc, inShadow(doc), { runs: 5 });
    const all = exportSnippets(report.recommendation!, { shadow: true, tested: report.tested });
    expect(run(doc, all.javascript)).toBe(inShadow(doc));
    expect(all.cypress).toContain('includeShadowDom');
  });
  it('says when Cypress and plain JavaScript cannot express the locator', () => {
    const { cypress, javascript } = snippets(SHADOW, inShadow, '.c2 > div > button');
    expect(cypress).toMatch(/^\/\/ The target is in a shadow root/);
    expect(javascript).toMatch(/^\/\/ None/);
  });
  it('reaches a target in an iframe', () => {
    const { doc, playwright, cypress, javascript } = snippets(FRAME, inFrame, "frameLocator('iframe').locator('form button')");
    expect(playwright).toBe("const target = page.frameLocator('iframe').locator('form button');\n");
    expect(cypress).toContain("cy.get('iframe').its('0.contentDocument')");
    Object.defineProperty(one(doc, 'iframe'), 'contentDocument', { value: frameDocument(one(doc, 'iframe')) });
    expect(run(doc, javascript)).toBe(inFrame(doc));
  });
});
