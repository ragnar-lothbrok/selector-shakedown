import { describe, expect, it } from 'vitest';
import {
  MUTATIONS, RULE_ACTIONS, RuleError, createRng, parseRules, replayTrial, shakedown, type Mutation,
} from '../src/engine/index.js';
import { example, one, page } from './helpers.js';

const HTML = `<main>
  <ul>
    <li class="card" data-testid="card"><span class="badge">New</span><button class="btn" data-testid="add">Add to cart</button></li>
    <li class="card" data-testid="card"><span class="badge">Sale</span><button class="btn" data-testid="add">Add to cart</button></li>
    <li class="card" data-testid="card"><button class="btn" data-testid="add">Add to cart</button></li>
  </ul>
</main>`;

function apply(steps: unknown[], seed = 'x') {
  const doc = page(HTML);
  const target = one(doc, 'li:nth-child(2) button');
  const [rule] = parseRules([{ id: 'mine', steps }]);
  const change = (rule as Mutation).apply({ doc, target, rng: createRng(seed) });
  return { doc, target, change };
}

describe('change rules: what each action does', () => {
  it('rename-attribute moves the value to the new name', () => {
    const { doc, change } = apply([{ action: 'rename-attribute', from: 'data-testid', to: 'data-qa' }]);
    expect(doc.querySelectorAll('[data-testid]')).toHaveLength(0);
    expect(doc.querySelectorAll('[data-qa="add"]')).toHaveLength(3);
    expect(change).toBe('data-testid renamed to data-qa on 6 elements');
  });
  it('keeps to the elements that "where" matches', () => {
    const { doc } = apply([{ action: 'rename-attribute', from: 'data-testid', to: 'data-qa', where: 'button' }]);
    expect(doc.querySelectorAll('li[data-testid="card"]')).toHaveLength(3);
    expect(doc.querySelectorAll('button[data-qa]')).toHaveLength(3);
  });
  it('remove-attribute and set-attribute', () => {
    const { doc, change } = apply([
      { action: 'remove-attribute', name: 'data-testid', where: 'li' },
      { action: 'set-attribute', name: 'aria-label', value: 'Buy', where: 'button' },
    ]);
    expect(doc.querySelectorAll('li[data-testid]')).toHaveLength(0);
    expect(doc.querySelectorAll('button[aria-label="Buy"]')).toHaveLength(3);
    expect(change).toBe('data-testid removed from 3 elements. aria-label set to "Buy" on 3 elements');
  });
  it('rename-class changes one class and leaves the others', () => {
    const { doc } = apply([{ action: 'rename-class', from: 'btn', to: 'button' }]);
    expect(doc.querySelectorAll('.btn')).toHaveLength(0);
    expect(doc.querySelectorAll('button.button')).toHaveLength(3);
    expect(doc.querySelectorAll('li.card')).toHaveLength(3);
  });
  it('replace-text changes visible text only', () => {
    const { doc, change } = apply([{ action: 'replace-text', from: 'cart', to: 'basket' }]);
    expect(one(doc, 'button').textContent).toBe('Add to basket');
    expect(change).toBe('"cart" replaced with "basket" in 3 pieces of text');
  });
  it('remove-element never removes the target or what it sits in', () => {
    const { doc, target, change } = apply([{ action: 'remove-element', where: 'li, .badge, button' }]);
    expect(doc.contains(target)).toBe(true);
    expect(doc.querySelectorAll('li')).toHaveLength(1);
    expect(doc.querySelectorAll('button')).toHaveLength(1);
    expect(doc.querySelectorAll('.badge')).toHaveLength(0);
    expect(change).toBe('3 elements removed'); // two cards and the badge next to the target
  });
  it('wrap puts each match in a new element and keeps the target itself', () => {
    const { doc, target } = apply([{ action: 'wrap', where: 'button', tag: 'span' }]);
    expect(doc.querySelectorAll('li > span > button')).toHaveLength(3);
    expect(target.parentElement?.localName).toBe('span');
    expect(apply([{ action: 'wrap', where: 'li' }]).doc.querySelectorAll('ul > div > li')).toHaveLength(3);
  });
  it('returns null when the page has nothing to change', () => {
    expect(apply([{ action: 'remove-attribute', name: 'data-nope' }]).change).toBeNull();
    expect(apply([{ action: 'rename-class', from: 'nope', to: 'x' }]).change).toBeNull();
  });
  it('"chance" picks some of the matches, the same ones for the same seed', () => {
    const steps = [{ action: 'rename-attribute', from: 'data-testid', to: 'data-qa', chance: 0.5 }];
    const counts = new Set<number>();
    for (let i = 0; i < 30; i++) counts.add(apply(steps, `seed-${i}`).doc.querySelectorAll('[data-qa]').length);
    expect(counts.size).toBeGreaterThan(2);
    expect(Math.max(...counts)).toBeLessThanOrEqual(6);
    expect(apply(steps, 'same').doc.body.innerHTML).toBe(apply(steps, 'same').doc.body.innerHTML);
  });
  it('never touches <head>', () => {
    const doc = page('<html><head><meta name="x" data-a="1"><title>T</title></head><body><p data-a="2" id="t">T</p></body></html>');
    const [rule] = parseRules([{ id: 'mine', steps: [{ action: 'remove-attribute', name: 'data-a' }, { action: 'replace-text', from: 'T', to: 'U' }] }]);
    (rule as Mutation).apply({ doc, target: one(doc, '#t'), rng: createRng('x') });
    expect(doc.querySelector('meta')?.getAttribute('data-a')).toBe('1');
    expect(doc.title).toBe('T');
    expect(one(doc, '#t').textContent).toBe('U');
  });
});

describe('change rules: bad rules are refused with a reason', () => {
  const bad: Array<[string, unknown, RegExp]> = [
    ['not a list', 'nope', /must be a list/],
    ['unknown top-level field', { rules: [], extra: 1 }, /Unknown field "extra"/],
    ['rule is not an object', [3], /Rule 1 must be an object/],
    ['missing id', [{ steps: [{ action: 'wrap', where: 'p' }] }], /"id" must be/],
    ['id with capitals', [{ id: 'Mine', steps: [{ action: 'wrap', where: 'p' }] }], /"id" must be/],
    ['id of a built-in change', [{ id: 'edit-text', steps: [{ action: 'wrap', where: 'p' }] }], /built-in change/],
    ['same id twice', [{ id: 'a', steps: [{ action: 'wrap', where: 'p' }] }, { id: 'a', steps: [{ action: 'wrap', where: 'p' }] }], /used twice/],
    ['no steps', [{ id: 'a', steps: [] }], /at least one step/],
    ['unknown rule field', [{ id: 'a', step: [] }], /unknown field "step"/],
    ['unknown action', [{ id: 'a', steps: [{ action: 'explode' }] }], /"action" must be one of/],
    ['missing field', [{ id: 'a', steps: [{ action: 'rename-attribute', from: 'a' }] }], /needs "to"/],
    ['field of another action', [{ id: 'a', steps: [{ action: 'wrap', where: 'p', from: 'a' }] }], /does not take "from"/],
    ['from equals to', [{ id: 'a', steps: [{ action: 'rename-class', from: 'a', to: 'a' }] }], /are the same/],
    ['bad attribute name', [{ id: 'a', steps: [{ action: 'remove-attribute', name: 'a b' }] }], /not an attribute name/],
    ['event handler', [{ id: 'a', steps: [{ action: 'set-attribute', name: 'onclick', value: 'x()', where: 'p' }] }], /may not set onclick/],
    ['inline style', [{ id: 'a', steps: [{ action: 'set-attribute', name: 'style', value: 'x', where: 'p' }] }], /may not set style/],
    ['set-attribute without where', [{ id: 'a', steps: [{ action: 'set-attribute', name: 'title', value: 'x' }] }], /needs "where"/],
    ['wrap in a script', [{ id: 'a', steps: [{ action: 'wrap', where: 'p', tag: 'script' }] }], /"tag" must be one of/],
    ['chance of zero', [{ id: 'a', steps: [{ action: 'wrap', where: 'p', chance: 0 }] }], /"chance" must be/],
    ['chance above one', [{ id: 'a', steps: [{ action: 'wrap', where: 'p', chance: 2 }] }], /"chance" must be/],
    ['too many rules', Array.from({ length: 51 }, (_, i) => ({ id: `r${i}`, steps: [{ action: 'wrap', where: 'p' }] })), /At most 50/],
  ];
  for (const [name, input, message] of bad) {
    it(name, () => {
      expect(() => parseRules(input)).toThrow(RuleError);
      expect(() => parseRules(input)).toThrow(message);
    });
  }
  it('a broken CSS selector is reported when the rule runs', () => {
    expect(() => apply([{ action: 'wrap', where: 'li[' }])).toThrow(/Rule "mine": "li\[" is not a CSS selector/);
  });
  it('has a check for every action', () => {
    expect([...RULE_ACTIONS].sort()).toEqual(['remove-attribute', 'remove-element', 'rename-attribute', 'rename-class', 'replace-text', 'set-attribute', 'wrap']);
  });
});

describe('change rules in a run', () => {
  const rules = () => parseRules({ rules: [{ id: 'test-id-renamed', label: 'Test ids move', steps: [{ action: 'rename-attribute', from: 'data-testid', to: 'data-qa' }] }] });

  it('are tested next to the built-in changes and show what breaks', () => {
    const doc = example('product-page');
    const target = one(doc, '#add-to-cart');
    const options = { runs: 4, locators: ["getByTestId('add-to-cart')", '#add-to-cart'], generate: false };
    const without = shakedown(doc, target, options);
    const report = shakedown(doc, target, { ...options, extraMutations: rules() });
    expect(without.mutations.map((m) => m.id)).not.toContain('test-id-renamed');
    expect(report.mutations).toHaveLength(MUTATIONS.length + 1);
    expect(report.mutations.at(-1)).toMatchObject({ id: 'test-id-renamed', label: 'Test ids move', trials: 4, skipped: 0 });
    const byText = Object.fromEntries(report.tested.map((r) => [r.text, r.byMutation['test-id-renamed']]));
    expect(byText["getByTestId('add-to-cart')"]).toMatchObject({ survived: 0, missing: 4, trials: 4 });
    expect(byText['#add-to-cart']).toMatchObject({ survived: 4, trials: 4 });
    expect(report.trials.length).toBe(without.trials.length + 4);
  });
  it('join the mix of "several at once", and leave it as it was without rules', () => {
    const doc = example('product-page');
    const target = one(doc, '#add-to-cart');
    const changes = (extra: Mutation[]) =>
      shakedown(doc, target, { runs: 30, mutations: ['combined'], generate: false, locators: ['#add-to-cart'], extraMutations: extra }).trials.map((t) => t.change);
    expect(changes(rules()).some((change) => change.includes('data-testid renamed to data-qa'))).toBe(true);
    expect(changes([]).some((change) => change.includes('data-qa'))).toBe(false);
  });
  it('can be picked by id, alone', () => {
    const doc = example('product-page');
    const report = shakedown(doc, one(doc, '#add-to-cart'), { runs: 2, mutations: ['test-id-renamed'], extraMutations: rules() });
    expect(report.mutations.map((m) => m.id)).toEqual(['test-id-renamed']);
    expect(report.trials).toHaveLength(2);
  });
  it('are unknown ids when they are not passed in', () => {
    const doc = example('product-page');
    expect(() => shakedown(doc, one(doc, '#add-to-cart'), { mutations: ['test-id-renamed'] })).toThrow(/Unknown mutation "test-id-renamed"/);
  });
  it('refuses a second mutation with an id already in use', () => {
    const doc = example('product-page');
    const clash: Mutation = { id: 'wrap', label: 'x', description: 'x', apply: () => null };
    expect(() => shakedown(doc, one(doc, '#add-to-cart'), { extraMutations: [clash] })).toThrow(/share the id "wrap"/);
  });
  it('replay rebuilds the same changed page, given the same rules', () => {
    const doc = example('shop-listing');
    const target = one(doc, 'li:nth-child(2) button');
    const extra = parseRules([{ id: 'some-ids', steps: [{ action: 'remove-attribute', name: 'data-testid', chance: 0.5 }] }]);
    const report = shakedown(doc, target, { runs: 3, mutations: ['some-ids'], extraMutations: extra });
    const trial = report.trials[1]!;
    const first = replayTrial(doc, target, trial, extra);
    const second = replayTrial(doc, target, trial, extra);
    expect(first.change).toBe(trial.change);
    expect(first.doc.body.innerHTML).toBe(second.doc.body.innerHTML);
    expect(first.doc.body.innerHTML).not.toBe(doc.body.innerHTML);
    expect(() => replayTrial(doc, target, trial)).toThrow(/Unknown mutation/);
  });
  it('leaves the original page alone', () => {
    const doc = example('shop-listing');
    const before = doc.documentElement.outerHTML;
    shakedown(doc, one(doc, 'li:nth-child(2) button'), { runs: 2, extraMutations: rules() });
    expect(doc.documentElement.outerHTML).toBe(before);
  });
});
