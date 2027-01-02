import { chainOf, childElements, classesOf, normalise, shorten, tagOf, textNodesIn } from './dom.js';
import { isGeneratedId, splitHashedClass } from './names.js';
import type { Rng } from './rng.js';
import { allRoots, cloneAcross, containerOf, containsAcross, elementsAcross, isShadowRoot, queryEverywhere } from './tree.js';

export interface MutationContext {
  doc: Document;
  /** The true target, held by reference. It is never removed or replaced. */
  target: Element;
  rng: Rng;
}

export interface Mutation {
  id: string;
  label: string;
  description: string;
  /** Changes the document. Returns what changed, or null when the page has nothing to change. */
  apply(context: MutationContext): string | null;
}

const ID_LISTS = ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-activedescendant', 'headers', 'form', 'list'];

/** Renames ids under a root and keeps everything that points at them working. */
function renameIds(elements: Element[], renames: Map<string, string>) {
  elements.forEach((el) => {
    const id = el.getAttribute('id');
    if (id !== null && renames.has(id)) el.setAttribute('id', renames.get(id) as string);
    for (const attr of ID_LISTS) {
      const value = el.getAttribute(attr);
      if (value) el.setAttribute(attr, value.split(/\s+/).map((ref) => renames.get(ref) ?? ref).join(' '));
    }
    const href = el.getAttribute('href');
    if (href?.startsWith('#') && renames.has(href.slice(1))) el.setAttribute('href', `#${renames.get(href.slice(1))}`);
  });
}

function renameClasses(doc: Document, rename: (name: string) => string) {
  queryEverywhere(doc, '[class]').forEach((el) => {
    const before = classesOf(el);
    const after = before.map(rename);
    if (after.some((name, i) => name !== before[i])) el.setAttribute('class', after.join(' '));
  });
}

function randomHash(rng: Rng, length: number): string {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
  let out = rng.pick([...letters]) + String(rng.int(10)) + rng.pick([...letters]);
  while (out.length < length) out += rng.pick([...letters, ...'0123456789']);
  return out;
}

const rehashClasses: Mutation = {
  id: 'rehash-classes',
  label: 'Hashed classes change',
  description: 'Every class that looks build-generated (css-1k2j3h, Button_root__x7Yz9) gets a new hash, as after a new build.',
  apply({ doc, rng }) {
    const renames = new Map<string, string>();
    queryEverywhere(doc, '[class]').forEach((el) => {
      for (const name of classesOf(el)) {
        const hashed = splitHashedClass(name);
        if (hashed && !renames.has(name)) renames.set(name, hashed.prefix + randomHash(rng, hashed.hash.length));
      }
    });
    if (renames.size === 0) return null;
    renameClasses(doc, (name) => renames.get(name) ?? name);
    return `${renames.size} hashed class name${renames.size === 1 ? '' : 's'} changed`;
  },
};

const regenerateIds: Mutation = {
  id: 'regenerate-ids',
  label: 'Generated ids change',
  description: 'Every id that looks generated (:r3:, ember412, field-90817) gets a new value. Labels and ARIA references follow.',
  apply({ doc, rng }) {
    const renames = new Map<string, string>();
    queryEverywhere(doc, '[id]').forEach((el) => {
      const id = el.getAttribute('id') ?? '';
      if (!isGeneratedId(id) || renames.has(id)) return;
      const next = id.replace(/\d+|(?<=:[a-z]*)[a-z](?=:$)/g, (part) => {
        const size = Math.max(part.length, 2);
        return String(10 ** (size - 1) + rng.int(9 * 10 ** (size - 1)));
      });
      renames.set(id, next === id ? `${id}${rng.int(90) + 10}` : next);
    });
    if (renames.size === 0) return null;
    renameIds(queryEverywhere(doc, '*'), renames);
    return `${renames.size} generated id${renames.size === 1 ? '' : 's'} changed`;
  },
};

const renameNames: Mutation = {
  id: 'rename-names',
  label: 'A class or id is renamed',
  description: 'One hand-written class or id, on the target or something around it, is renamed across the page, as in a refactor.',
  apply({ doc, target, rng }) {
    const names = chainOf(target).flatMap((el, depth) => {
      const id = el.getAttribute('id');
      const own = [
        ...classesOf(el).filter((name) => !splitHashedClass(name)).map((name) => ({ kind: 'class', name })),
        ...(id && !isGeneratedId(id) ? [{ kind: 'id', name: id }] : []),
      ];
      return depth === 0 ? [...own, ...own] : own; // the target's own names are twice as likely
    });
    if (names.length === 0) return null;
    const { kind, name } = rng.pick(names);
    const next = rng.pick([`${name}-v2`, `new-${name}`, `${name}-item`]);
    if (kind === 'id') renameIds(queryEverywhere(doc, '*'), new Map([[name, next]]));
    else renameClasses(doc, (existing) => (existing === name ? next : existing));
    return `${kind} "${name}" renamed to "${next}"`;
  },
};

const NO_DIV_INSIDE = new Set('ul ol menu table thead tbody tfoot tr select optgroup datalist dl svg g'.split(' '));
const TEXT_ONLY = new Set('p span button label a h1 h2 h3 h4 h5 h6 strong em small b i'.split(' '));

/** A wrapper around slotted content has to take the slot over, or the content would vanish from the page. */
export function moveSlot(el: Element, wrapper: Element) {
  const container = containerOf(el);
  const slot = container && !isShadowRoot(container) && container.shadowRoot ? el.getAttribute('slot') : null;
  if (slot === null) return;
  wrapper.setAttribute('slot', slot);
  el.removeAttribute('slot');
}

const wrapElements: Mutation = {
  id: 'wrap',
  label: 'Wrappers appear',
  description: 'One or two extra wrapper elements are added around the target or its ancestors.',
  apply({ target, rng }) {
    const allowed = chainOf(target).filter((el) => {
      const parent = containerOf(el);
      return parent && !NO_DIV_INSIDE.has(tagOf(parent)) && el.namespaceURI === el.ownerDocument.documentElement.namespaceURI;
    });
    if (allowed.length === 0) return null;
    const chosen = rng.shuffle(allowed).slice(0, 1 + rng.int(2));
    for (const el of chosen) {
      const parent = containerOf(el) as Element | ShadowRoot;
      const wrapper = el.ownerDocument.createElement(TEXT_ONLY.has(tagOf(parent)) ? 'span' : 'div');
      moveSlot(el, wrapper);
      parent.insertBefore(wrapper, el);
      wrapper.appendChild(el);
    }
    return `Wrapper added around ${chosen.map((el) => `<${tagOf(el)}>`).join(' and ')}`;
  },
};

const reorderSiblings: Mutation = {
  id: 'reorder-siblings',
  label: 'Siblings are reordered',
  description: 'The target, or an ancestor of it, swaps places among siblings of the same tag, such as cards in a list.',
  apply({ target, rng }) {
    const spots = chainOf(target)
      .map((el) => {
        const parent = containerOf(el);
        const siblings = parent && tagOf(parent) !== 'tr' ? childElements(parent) : [];
        const alike = siblings.filter((other) => tagOf(other) === tagOf(el));
        return { el, group: alike };
      })
      .filter(({ group }) => group.length > 1);
    if (spots.length === 0) return null;
    const { el, group } = rng.pick(spots);
    const from = group.indexOf(el);
    const order = rng.shuffle(group);
    if (order[from] === el) {
      // Make sure the branch that holds the target really moves.
      const to = (from + 1 + rng.int(group.length - 1)) % group.length;
      [order[from], order[to]] = [order[to] as Element, el];
    }
    // Swap through placeholders so text between the elements stays where it is.
    const slots = group.map((item) => {
      const slot = item.ownerDocument.createComment('');
      item.replaceWith(slot);
      return slot;
    });
    slots.forEach((slot, i) => slot.replaceWith(order[i] as Element));
    return `${group.length} <${tagOf(el)}> siblings reordered; the one with the target moved from ${from + 1} to ${order.indexOf(el) + 1}`;
  },
};

const insertSibling: Mutation = {
  id: 'insert-sibling',
  label: 'A sibling is inserted',
  description: 'A new element appears next to the target or an ancestor: a copy of a similar sibling with new text, or a notice.',
  apply({ doc, target, rng }) {
    const spots = chainOf(target)
      .map((el) => {
        const parent = containerOf(el);
        if (!parent) return null;
        const alike = childElements(parent).filter((other) => other !== el && tagOf(other) === tagOf(el));
        return { el, parent, alike };
      })
      .filter((spot) => spot !== null)
      .filter(({ parent, alike }) => alike.length > 0 || !NO_DIV_INSIDE.has(tagOf(parent)));
    if (spots.length === 0) return null;
    const { el, parent, alike } = rng.pick(spots);
    let added: Element;
    let what: string;
    if (alike.length > 0) {
      const source = rng.pick(alike);
      added = cloneAcross(source);
      makeCopyDistinct(doc, added);
      what = `Copy of a similar <${tagOf(source)}>`;
    } else {
      added = el.ownerDocument.createElement(TEXT_ONLY.has(tagOf(parent)) ? 'span' : 'div');
      added.setAttribute('class', 'notice');
      added.textContent = rng.pick(['Free delivery this week', 'We have updated our terms', 'New season, new range']);
      what = `Notice <${tagOf(added)}>`;
    }
    const before = rng.chance(0.7);
    parent.insertBefore(added, before ? el : el.nextSibling);
    return `${what} inserted ${before ? 'before' : 'after'} <${tagOf(el)}>`;
  },
};

/** A copied sibling needs its own ids, test ids and first line of text. */
function makeCopyDistinct(doc: Document, copy: Element) {
  const inside = [copy, ...elementsAcross(copy)];
  const roots = allRoots(doc);
  const ids = new Map<string, string>();
  for (const el of inside) {
    const id = el.getAttribute('id');
    if (id) ids.set(id, `${id}-new`);
    for (const attr of ['data-testid', 'data-test', 'data-cy', 'data-qa', 'name']) {
      const value = el.getAttribute(attr);
      // Values already shared between siblings stay shared; one-off values must not be duplicated.
      if (value && roots.flatMap((root) => Array.from(root.querySelectorAll(`[${attr}]`))).filter((other) => other.getAttribute(attr) === value).length === 1) {
        el.setAttribute(attr, `${value}-new`);
      }
    }
  }
  renameIds(inside, ids);
  const first = textNodesIn(copy)[0];
  if (first) first.nodeValue = `New: ${normalise(first.nodeValue)}`;
}

interface TextSource {
  where: string;
  read(): string;
  write(text: string): void;
}

const TEXT_ATTRIBUTES = ['aria-label', 'placeholder', 'title', 'alt'];
const SYNONYMS: Array<[RegExp, string]> = [
  [/\badd to cart\b/i, 'Add to basket'],
  [/\bbuy now\b/i, 'Order now'],
  [/\bsign up\b/i, 'Create account'],
  [/\bsign in\b/i, 'Log in'],
  [/\blog in\b/i, 'Sign in'],
  [/\bsubmit\b/i, 'Send'],
  [/\bsend\b/i, 'Submit'],
  [/\bsearch\b/i, 'Find'],
  [/\bsave\b/i, 'Keep'],
  [/\be-?mail\b/i, 'Email address'],
  [/\bphone\b/i, 'Mobile'],
  [/\bdetails\b/i, 'More information'],
  [/\bcart\b/i, 'Basket'],
];

function editWords(text: string, rng: Rng): string {
  const clean = normalise(text);
  const synonym = SYNONYMS.find(([pattern]) => pattern.test(clean));
  const reword = () => {
    if (synonym) return clean.replace(synonym[0], synonym[1]);
    const words = clean.split(' ');
    if (words.length === 1) return rng.pick(['Continue', 'More', 'View', 'Open']);
    words[rng.int(words.length)] = rng.pick(['other', 'main', 'new', 'extra']);
    return words.join(' ');
  };
  // Half the edits change the words; the rest only change case or add to them.
  const edits: Array<() => string> = [
    reword,
    reword,
    () => (clean === clean.toUpperCase() ? clean.charAt(0) + clean.slice(1).toLowerCase() : clean.toUpperCase()),
    () => `${clean} ${rng.pick(['now', 'today', '(new)'])}`,
  ];
  const edited = rng.pick(edits)();
  return edited === clean ? `${clean} now` : edited;
}

function textNodeSource(node: Text, where: string): TextSource {
  return { where, read: () => node.nodeValue ?? '', write: (text) => void (node.nodeValue = text) };
}

/** Words that name the target: its own text, naming attributes and labels. */
function ownText(target: Element): TextSource[] {
  const sources = textNodesIn(target).map((node) => textNodeSource(node, 'on the target'));
  const attributes = [...TEXT_ATTRIBUTES];
  if (tagOf(target) === 'input' && ['submit', 'button', 'reset'].includes(target.getAttribute('type') ?? '')) attributes.push('value');
  for (const attr of attributes) {
    if (normalise(target.getAttribute(attr))) {
      sources.push({
        where: `in the target's ${attr}`,
        read: () => target.getAttribute(attr) ?? '',
        write: (text) => target.setAttribute(attr, text),
      });
    }
  }
  const labels = new Set<Element>((target as HTMLInputElement).labels ?? []);
  for (const id of (target.getAttribute('aria-labelledby') ?? '').split(/\s+/)) {
    const ref = id ? (target.getRootNode() as Document | ShadowRoot).getElementById(id) : null;
    if (ref) labels.add(ref);
  }
  for (const label of labels) {
    if (label !== target) sources.push(...textNodesIn(label).map((node) => textNodeSource(node, "in the target's label")));
  }
  return sources;
}

/** Text in the closest ancestors that hold more than the target itself. */
function nearbyText(target: Element, own: TextSource[]): TextSource[] {
  const ownTexts = new Set(own.map((source) => source.read()));
  for (const ancestor of chainOf(target).slice(1)) {
    const nodes = textNodesIn(ancestor).filter((node) => !containsAcross(target, node) && !ownTexts.has(node.nodeValue ?? ''));
    if (nodes.length) return nodes.slice(0, 12).map((node) => textNodeSource(node, 'near the target'));
  }
  return [];
}

const editText: Mutation = {
  id: 'edit-text',
  label: 'Text is edited',
  description: "One piece of copy changes: half the time the target's own text or label, otherwise text close to it.",
  apply({ target, rng }) {
    const own = ownText(target);
    const near = nearbyText(target, own);
    const useOwn = near.length === 0 || (own.length > 0 && rng.chance(0.5));
    const sources = useOwn ? own : near;
    if (sources.length === 0) return null;
    const source = rng.pick(sources);
    const before = normalise(source.read());
    const after = editWords(before, rng);
    source.write(after);
    return `Text ${source.where} changed from "${shorten(before, 40)}" to "${shorten(after, 40)}"`;
  },
};

const removeAttribute: Mutation = {
  id: 'remove-attribute',
  label: 'An attribute is removed',
  description: 'One data-*, aria-label, title, name, placeholder, alt or role attribute disappears from the target or an ancestor.',
  apply({ target, rng }) {
    const found = chainOf(target).flatMap((el, depth) => {
      const names = Array.from(el.attributes)
        .map((attr) => attr.name)
        .filter((name) => name.startsWith('data-') || ['aria-label', 'title', 'name', 'placeholder', 'alt', 'role'].includes(name))
        .map((name) => ({ el, name }));
      return depth === 0 ? [...names, ...names] : names;
    });
    if (found.length === 0) return null;
    const { el, name } = rng.pick(found);
    el.removeAttribute(name);
    return `${name} removed from ${el === target ? 'the target' : `an ancestor <${tagOf(el)}>`}`;
  },
};

const SINGLE: readonly Mutation[] = [
  rehashClasses,
  regenerateIds,
  renameNames,
  wrapElements,
  reorderSiblings,
  insertSibling,
  editText,
  removeAttribute,
];

/** Three changes in one go. Rules of the user's own join the mix when there are any. */
export const combineMutations = (extra: readonly Mutation[] = []): Mutation => ({
  id: 'combined',
  label: 'Several at once',
  description: 'Three of the changes above in one go, closer to a real release.',
  apply(context) {
    const changes: string[] = [];
    for (const mutation of context.rng.shuffle([...SINGLE, ...extra])) {
      const change = mutation.apply(context);
      if (change) changes.push(change);
      if (changes.length === 3) break;
    }
    return changes.length ? changes.join('. ') : null;
  },
});

export const MUTATIONS: readonly Mutation[] = [...SINGLE, combineMutations()];
