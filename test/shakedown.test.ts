import { describe, expect, it } from 'vitest';
import { exportSnippets, formatLocator, parseLocator, replayTrial, shakedown, type LocatorReport, type Report } from '../src/engine/index.js';
import { example, one, page } from './helpers.js';

const byText = (list: LocatorReport[], text: string) => list.find((r) => r.text === text);
const listing = (options = {}) => {
  const doc = example('shop-listing');
  return shakedown(doc, one(doc, 'li:nth-child(2) button'), options);
};

describe('uniqueness', () => {
  it('tests only locators that find the target alone, and says why others are out', () => {
    const report = listing({
      runs: 2,
      locators: ['.btn', 'li:nth-child(2) button', 'li:nth-child(3) button', '.gone', 'li[', "getByRole('x'"],
    });
    const baseline = (text: string) => byText([...report.tested, ...report.rejected], text)?.baseline.outcome;
    expect(baseline('.btn')).toBe('ambiguous');
    expect(byText(report.rejected, '.btn')?.baseline.matches).toBe(4);
    expect(baseline('li:nth-child(2) button')).toBe('survived');
    expect(baseline('li:nth-child(3) button')).toBe('wrong');
    expect(baseline('.gone')).toBe('missing');
    expect(baseline('li[')).toBe('invalid');
    expect(baseline("getByRole('x'")).toBe('invalid');
    expect(report.tested.every((r) => r.baseline.outcome === 'survived')).toBe(true);
    expect(report.rejected.every((r) => r.trials === 0)).toBe(true);
  });
  it('every tested candidate still parses to itself', () => {
    for (const r of listing({ runs: 1 }).tested) expect(formatLocator(parseLocator(r.text))).toBe(r.text);
  });
});

describe('outcomes', () => {
  it('counts a positional selector that lands on another card as wrong, not missing', () => {
    const report = listing({ mutations: ['reorder-siblings'], generate: false, locators: ['li:nth-child(2) button', '.nothing-here'] });
    const positional = report.tested[0] as LocatorReport;
    expect(positional.trials).toBe(20);
    expect(positional.wrong).toBe(20);
    expect(positional.missing).toBe(0);
    expect(positional.score).toBe(0);
    expect(report.recommendation).toBeNull();
    const hit = report.trials[0]?.hits[positional.id];
    expect(hit?.outcome).toBe('wrong');
    expect(hit?.found).toContain('<button');
  });
  it('counts a hashed class as missing after a rebuild', () => {
    const doc = page('<main><button class="Btn_a1Bc3">Go</button></main>');
    const report = shakedown(doc, one(doc, 'button'), { mutations: ['rehash-classes'], locators: ['.Btn_a1Bc3'], generate: false });
    expect(report.tested[0]).toMatchObject({ missing: 20, wrong: 0, survived: 0 });
  });
  it('counts extra matches as ambiguous and notes when the first is another element', () => {
    const doc = page('<main><section><p>One</p></section><section><button>Go</button><p>Two</p></section></main>');
    const report = shakedown(doc, one(doc, 'button'), {
      mutations: ['insert-sibling'], runs: 60, locators: ['section:has(button) > *:not(p)'], generate: false,
    });
    const tested = report.tested[0] as LocatorReport;
    expect(tested.ambiguous).toBeGreaterThan(0);
    expect(tested.ambiguousFirstWrong).toBeGreaterThan(0);
    expect(tested.ambiguousFirstWrong).toBeLessThanOrEqual(tested.ambiguous);
    expect(tested.wrong).toBe(0);
  });
  it('tells the true target from an identical twin, with no marker in the page', () => {
    const doc = page('<main><button>Go</button><button>Go</button></main>');
    const target = doc.querySelectorAll('button')[1] as Element;
    const report = shakedown(doc, target, { mutations: ['reorder-siblings'], locators: ['button:nth-child(2)'], generate: false });
    expect(report.tested[0]).toMatchObject({ wrong: 20 });
    const changed = replayTrial(doc, target, { mutation: 'reorder-siblings', seed: report.trials[0]?.seed as string });
    expect(changed.doc.body.innerHTML).toBe('<main><button>Go</button><button>Go</button></main>');
    expect(changed.doc.querySelectorAll('button')[0]).toBe(changed.target);
  });
  it('adds up, and leaves mutations with nothing to change out of the count', () => {
    const doc = page('<main><p>Text</p><button>Go</button></main>');
    const report = shakedown(doc, one(doc, 'button'));
    expect(report.mutations.find((m) => m.id === 'rehash-classes')).toMatchObject({ trials: 0, skipped: 20 });
    for (const r of report.tested) {
      expect(r.trials).toBe(report.trials.length);
      expect(r.survived + r.missing + r.wrong + r.ambiguous).toBe(r.trials);
      expect(Object.values(r.byMutation).reduce((n, t) => n + t.survived, 0)).toBe(r.survived);
    }
  });
});

describe('repeatability', () => {
  it('gives the same report for the same seed and a different one for another', () => {
    const plain = (report: Report) => JSON.stringify(report);
    expect(plain(listing({ runs: 5 }))).toBe(plain(listing({ runs: 5 })));
    expect(plain(listing({ runs: 5, seed: 'other' }))).not.toBe(plain(listing({ runs: 5 })));
  });
  it('does not change the page it is given', () => {
    const doc = example('product-page');
    const before = doc.documentElement.outerHTML;
    shakedown(doc, one(doc, '#add-to-cart'), { runs: 3 });
    expect(doc.documentElement.outerHTML).toBe(before);
  });
  it('rejects bad input', () => {
    const doc = page('<p>x</p>');
    expect(() => shakedown(doc, doc.body)).toThrow(/inside the page body/);
    expect(() => shakedown(doc, one(doc, 'p'), { runs: 0 })).toThrow(/runs/);
    expect(() => shakedown(doc, one(doc, 'p'), { mutations: ['nope'] })).toThrow(/Unknown mutation/);
  });
});

describe('recommendation', () => {
  it('prefers a locator tied to meaning over a position in a list', () => {
    const { recommendation } = listing();
    expect(recommendation?.primary.text).toBe(
      "getByRole('listitem').filter({ hasText: 'Blue stoneware mug' }).getByRole('button', { name: 'Add to cart' })",
    );
    expect(recommendation?.fallbacks.every((f) => f.wrong <= f.trials * 0.05)).toBe(true);
  });
  it('does not recommend a locator that often finds the wrong element', () => {
    const report = listing({ generate: false, locators: ['li:nth-child(2) button'] });
    expect(report.tested[0]?.score).toBeGreaterThan(0.5);
    expect(report.recommendation).toBeNull();
  });
  it('adds fallbacks only when they help', () => {
    const doc = example('product-page');
    const { recommendation } = shakedown(doc, one(doc, '#add-to-cart'));
    expect(recommendation?.fallbacks.length).toBeGreaterThan(0);
    expect(recommendation?.chain.survived).toBeGreaterThan(recommendation?.primary.survived ?? Infinity);
  });
  it('exports snippets', () => {
    const doc = page('<main><button data-testid="go" class="x">It\'s on</button></main>');
    const report = shakedown(doc, one(doc, 'button'), { runs: 2 });
    const pick = (text: string) => byText(report.tested, text) as LocatorReport;
    const chain = report.recommendation!.chain;
    const role = "getByRole('button', { name: 'It\\'s on' })";
    const snippets = exportSnippets({ primary: pick(role), fallbacks: [pick("getByTestId('go')")], chain });
    expect(snippets.playwright).toContain(`page.${role}`);
    expect(snippets.playwright).toContain("page.getByTestId('go')");
    expect(snippets.cypress).toContain("cy.findByRole('button', { name: /It's\\s+on/i })");
    expect(snippets.cypress).toContain(`// cy.get('[data-testid="go"]')`);
    const run = new Function('document', `${snippets.javascript}; return target;`);
    expect(run(doc)).toBe(one(doc, 'button'));
    const xpath = exportSnippets({ primary: pick('/html/body/main/button'), fallbacks: [], chain });
    expect(new Function('document', 'XPathResult', `${xpath.javascript}; return target;`)(doc, doc.defaultView!.XPathResult)).toBe(one(doc, 'button'));
  });
});
