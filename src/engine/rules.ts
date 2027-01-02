import { classesOf, tagOf, textNodesIn } from './dom.js';
import { queryAcross } from './css.js';
import { MUTATIONS, moveSlot, type Mutation, type MutationContext } from './mutations.js';
import { allRoots, containsAcross } from './tree.js';

/*
 * Change rules written as data, so a team can describe the changes its own
 * site goes through ("data-test becomes data-qa") without writing code.
 */

/** Thrown when a set of rules is not written correctly. The message says which rule and why. */
export class RuleError extends Error {}

export const RULE_ACTIONS = [
  'rename-attribute', 'remove-attribute', 'set-attribute', 'rename-class', 'replace-text', 'remove-element', 'wrap',
] as const;
export type RuleAction = (typeof RULE_ACTIONS)[number];

/** Tags that wrap may add. Kept to plain containers. */
export const WRAP_TAGS = ['div', 'span', 'section', 'article'] as const;

const FIELDS: Record<RuleAction, { required: string[]; optional: string[] }> = {
  'rename-attribute': { required: ['from', 'to'], optional: ['where'] },
  'remove-attribute': { required: ['name'], optional: ['where'] },
  'set-attribute': { required: ['name', 'value', 'where'], optional: [] },
  'rename-class': { required: ['from', 'to'], optional: ['where'] },
  'replace-text': { required: ['from', 'to'], optional: ['where'] },
  'remove-element': { required: ['where'], optional: [] },
  wrap: { required: ['where'], optional: ['tag'] },
};

const ATTRIBUTE = /^[a-zA-Z_][\w.:-]*$/;
const CLASS = /^[^\s]+$/;
const ID = /^[a-z][a-z0-9-]*$/;
const MAX_RULES = 50;
const MAX_STEPS = 20;

interface Step {
  action: RuleAction;
  where?: string;
  from?: string;
  to?: string;
  name?: string;
  value?: string;
  tag?: string;
  chance: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function readStep(raw: unknown, at: string): Step {
  if (!isObject(raw)) throw new RuleError(`${at} must be an object`);
  const action = raw.action;
  if (typeof action !== 'string' || !(RULE_ACTIONS as readonly string[]).includes(action)) {
    throw new RuleError(`${at}: "action" must be one of ${RULE_ACTIONS.join(', ')}`);
  }
  const fields = FIELDS[action as RuleAction];
  const allowed = ['action', 'chance', ...fields.required, ...fields.optional];
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) throw new RuleError(`${at}: ${action} does not take "${key}". It takes ${allowed.slice(1).join(', ')}`);
  }
  for (const key of fields.required) {
    if (typeof raw[key] !== 'string' || (raw[key] === '' && key !== 'to' && key !== 'value')) throw new RuleError(`${at}: ${action} needs "${key}" as text`);
  }
  for (const key of fields.optional) {
    if (raw[key] !== undefined && (typeof raw[key] !== 'string' || raw[key] === '')) throw new RuleError(`${at}: "${key}" must be text`);
  }
  const chance = raw.chance === undefined ? 1 : raw.chance;
  if (typeof chance !== 'number' || !(chance > 0 && chance <= 1)) throw new RuleError(`${at}: "chance" must be a number above 0 and up to 1`);
  const step = { ...(raw as unknown as Step), chance };

  if (action === 'rename-attribute' || action === 'rename-class' || action === 'replace-text') {
    if (step.from === step.to) throw new RuleError(`${at}: "from" and "to" are the same`);
  }
  if (action === 'rename-attribute') {
    for (const key of ['from', 'to'] as const) if (!ATTRIBUTE.test(step[key] ?? '')) throw new RuleError(`${at}: "${key}" is not an attribute name`);
  }
  if (action === 'remove-attribute' || action === 'set-attribute') {
    if (!ATTRIBUTE.test(step.name ?? '')) throw new RuleError(`${at}: "name" is not an attribute name`);
    // Handlers and inline styles could make a changed page do something when it is shown.
    if (action === 'set-attribute' && /^(on|style$|srcdoc$)/i.test(step.name ?? '')) throw new RuleError(`${at}: set-attribute may not set ${step.name}`);
  }
  if (action === 'rename-class') {
    for (const key of ['from', 'to'] as const) if (!CLASS.test(step[key] ?? '')) throw new RuleError(`${at}: "${key}" must be one class name`);
  }
  if (action === 'wrap' && step.tag !== undefined && !(WRAP_TAGS as readonly string[]).includes(step.tag)) {
    throw new RuleError(`${at}: "tag" must be one of ${WRAP_TAGS.join(', ')}`);
  }
  return step;
}

function matching(doc: Document, step: Step, id: string, fallback: string): Element[] {
  const where = step.where ?? fallback;
  try {
    return allRoots(doc).filter((root): root is Document => root.nodeType === 9).flatMap((page) => [...queryAcross(page, where)]).filter((el) => !['html', 'head', 'body'].includes(tagOf(el)) && !el.closest('head'));
  } catch {
    throw new RuleError(`Rule "${id}": "${where}" is not a CSS selector`);
  }
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** Runs one step. Returns what changed, or null when nothing did. */
function applyStep(step: Step, id: string, { doc, target, rng }: MutationContext): string | null {
  const take = <T>(items: T[]): T[] => (step.chance === 1 ? items : items.filter(() => rng.chance(step.chance)));
  switch (step.action) {
    case 'rename-attribute': {
      const from = step.from as string;
      const to = step.to as string;
      const found = take(matching(doc, step, id, '*').filter((el) => el.hasAttribute(from)));
      for (const el of found) {
        el.setAttribute(to, el.getAttribute(from) ?? '');
        el.removeAttribute(from);
      }
      return found.length ? `${from} renamed to ${to} on ${count(found.length, 'element')}` : null;
    }
    case 'remove-attribute': {
      const name = step.name as string;
      const found = take(matching(doc, step, id, '*').filter((el) => el.hasAttribute(name)));
      for (const el of found) el.removeAttribute(name);
      return found.length ? `${name} removed from ${count(found.length, 'element')}` : null;
    }
    case 'set-attribute': {
      const name = step.name as string;
      const value = step.value as string;
      const found = take(matching(doc, step, id, '*').filter((el) => el.getAttribute(name) !== value));
      for (const el of found) el.setAttribute(name, value);
      return found.length ? `${name} set to "${value}" on ${count(found.length, 'element')}` : null;
    }
    case 'rename-class': {
      const from = step.from as string;
      const to = step.to as string;
      const found = take(matching(doc, step, id, '[class]').filter((el) => classesOf(el).includes(from)));
      for (const el of found) el.setAttribute('class', classesOf(el).map((name) => (name === from ? to : name)).join(' '));
      return found.length ? `class "${from}" renamed to "${to}" on ${count(found.length, 'element')}` : null;
    }
    case 'replace-text': {
      const from = step.from as string;
      const to = step.to as string;
      const nodes = new Set<Text>();
      if (step.where) for (const el of matching(doc, step, id, '')) for (const node of textNodesIn(el)) nodes.add(node);
      else for (const root of allRoots(doc)) if (root.nodeType === 9) for (const node of textNodesIn((root as Document).body)) nodes.add(node);
      const found = take([...nodes].filter((node) => (node.nodeValue ?? '').includes(from)));
      for (const node of found) node.nodeValue = (node.nodeValue ?? '').split(from).join(to);
      return found.length ? `"${from}" replaced with "${to}" in ${count(found.length, 'piece')} of text` : null;
    }
    case 'remove-element': {
      // The target and everything around it stay, or there would be nothing left to find.
      const found = take(matching(doc, step, id, '*').filter((el) => !containsAcross(el, target)));
      let removed = 0;
      for (const el of found) {
        if (!el.isConnected) continue; // already gone with a parent
        el.remove();
        removed++;
      }
      return removed ? `${count(removed, 'element')} removed` : null;
    }
    case 'wrap': {
      const tag = step.tag ?? 'div';
      const found = take(matching(doc, step, id, '*'));
      for (const el of found) {
        const wrapper = el.ownerDocument.createElement(tag);
        moveSlot(el, wrapper);
        el.replaceWith(wrapper);
        wrapper.append(el);
      }
      return found.length ? `${count(found.length, 'element')} wrapped in <${tag}>` : null;
    }
  }
}

/**
 * Reads change rules and returns them as mutations, ready for the
 * extraMutations option. Accepts a list of rules or { rules: [...] }.
 */
export function parseRules(input: unknown): Mutation[] {
  const list = isObject(input) && 'rules' in input ? input.rules : input;
  if (isObject(input)) {
    for (const key of Object.keys(input)) if (key !== 'rules') throw new RuleError(`Unknown field "${key}". A rules file holds "rules" and nothing else`);
  }
  if (!Array.isArray(list)) throw new RuleError('Rules must be a list, or an object with a "rules" list');
  if (list.length > MAX_RULES) throw new RuleError(`At most ${MAX_RULES} rules`);
  const seen = new Set<string>();
  return list.map((raw, i) => {
    const at = `Rule ${i + 1}`;
    if (!isObject(raw)) throw new RuleError(`${at} must be an object`);
    for (const key of Object.keys(raw)) {
      if (!['id', 'label', 'description', 'steps'].includes(key)) throw new RuleError(`${at}: unknown field "${key}". A rule has id, label, description and steps`);
    }
    const { id, label, description, steps } = raw;
    if (typeof id !== 'string' || !ID.test(id) || id.length > 40) throw new RuleError(`${at}: "id" must be lower case letters, digits and dashes, starting with a letter`);
    if (MUTATIONS.some((m) => m.id === id)) throw new RuleError(`${at}: "${id}" is the id of a built-in change. Pick another`);
    if (seen.has(id)) throw new RuleError(`${at}: the id "${id}" is used twice`);
    seen.add(id);
    for (const [key, value] of [['label', label], ['description', description]] as const) {
      if (value !== undefined && (typeof value !== 'string' || value.length > 300)) throw new RuleError(`Rule "${id}": "${key}" must be text of up to 300 characters`);
    }
    if (!Array.isArray(steps) || steps.length === 0) throw new RuleError(`Rule "${id}" needs a "steps" list with at least one step`);
    if (steps.length > MAX_STEPS) throw new RuleError(`Rule "${id}": at most ${MAX_STEPS} steps`);
    const read = steps.map((step, s) => readStep(step, `Rule "${id}", step ${s + 1}`));
    return {
      id,
      label: typeof label === 'string' && label ? label : id,
      description: typeof description === 'string' && description ? description : `Your own rule with ${count(read.length, 'step')}.`,
      apply(context) {
        const changes = read.map((step) => applyStep(step, id, context)).filter((change) => change !== null);
        return changes.length ? changes.join('. ') : null;
      },
    };
  });
}
