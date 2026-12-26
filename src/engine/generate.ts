import {
  chainOf, childElements, classesOf, cssIdent, cssString, normalise, parentOf, tagOf, textNodesIn, xpathString,
} from './dom.js';
import { formatLocator, parseLocator, type Locator, type Step } from './locator.js';
import type { Resolver } from './resolve.js';

/** Suggests locators for an element. They are not yet checked for uniqueness. */
export function generateCandidates(resolver: Resolver, target: Element): Locator[] {
  const out = new Map<string, Locator>();
  const add = (...steps: Step[]) => {
    const locator = { steps };
    const key = formatLocator(locator);
    if (!out.has(key)) out.set(key, locator);
  };
  const isUnique = (...steps: Step[]) => {
    const found = resolver.find({ steps });
    return found.length === 1 && found[0] === target;
  };

  const tag = tagOf(target);
  const testAttr = resolver.testIdAttribute;
  const testId = target.getAttribute(testAttr);
  const role = resolver.role(target);
  const name = resolver.name(target);
  const text = normalise(target.textContent);
  const usableRole = role && !['generic', 'none', 'presentation'].includes(role) ? role : null;

  if (testId) add({ kind: 'testid', id: testId });

  const roleStep: Step | null = usableRole
    ? { kind: 'role', role: usableRole, ...(name && name.length <= 80 ? { name } : {}) }
    : null;
  if (roleStep) {
    add(roleStep);
    if (name && !isUnique(roleStep)) add({ ...roleStep, exact: true } as Step);
  }
  for (const label of resolver.labels(target).map(normalise).filter((l) => l && l.length <= 80)) {
    const step: Step = { kind: 'label', text: label };
    add(step);
    if (!isUnique(step)) add({ ...step, exact: true });
  }
  if (text && text.length <= 80) {
    const step: Step = { kind: 'text', text };
    add(step);
    if (!isUnique(step)) add({ ...step, exact: true });
  }

  // Inside repeated items (cards, rows), scope by text that names the item.
  if (roleStep && !isUnique(roleStep)) {
    const item = chainOf(target).slice(1).find((el) => ['listitem', 'row', 'article'].includes(resolver.role(el) ?? ''));
    if (item) {
      const heading = item.querySelector('h1, h2, h3, h4, h5, h6, th');
      const label = normalise(heading?.textContent) || normalise(textNodesIn(item).find((n) => !target.contains(n))?.nodeValue);
      const itemRole = resolver.role(item) as string;
      if (label) add({ kind: 'role', role: itemRole }, { kind: 'filter', hasText: label }, roleStep);
      const itemTestId = item.getAttribute(testAttr);
      if (itemTestId) add({ kind: 'testid', id: itemTestId }, roleStep);
    }
  }

  const css = (value: string) => add({ kind: 'css', value });
  const id = target.getAttribute('id');
  if (id) css(`#${cssIdent(id)}`);
  for (const attr of ['name', 'aria-label', 'placeholder', 'title', 'href', 'alt']) {
    const value = target.getAttribute(attr);
    if (value && value.length <= 80) css(`${tag}[${attr}=${cssString(value)}]`);
  }
  const classes = classesOf(target);
  for (const one of classes.slice(0, 4)) css(`.${cssIdent(one)}`);
  if (classes.length > 1) css(`${tag}${classes.map((c) => `.${cssIdent(c)}`).join('')}`);
  const anchor = chainOf(target).slice(1).find((el) => el.getAttribute('id') || el.getAttribute(testAttr));
  if (anchor) {
    const anchorId = anchor.getAttribute('id');
    const base = anchorId ? `#${cssIdent(anchorId)}` : `[${testAttr}=${cssString(anchor.getAttribute(testAttr) ?? '')}]`;
    css(`${base} ${classes[0] ? `.${cssIdent(classes[0])}` : tag}`);
  }
  css(positionalCss(target));

  const xpath = (value: string) => add({ kind: 'xpath', value });
  if (text && text.length <= 80) xpath(`//${xpathTag(target)}[normalize-space()=${xpathString(text)}]`);
  if (id) xpath(`//*[@id=${xpathString(id)}]`);
  xpath(positionalXpath(target));

  return [...out.values()].filter((locator) => {
    // Odd attribute values could make a selector that does not parse.
    try {
      resolver.find(parseLocator(formatLocator(locator)));
      return true;
    } catch {
      return false;
    }
  });
}

function xpathTag(el: Element): string {
  // SVG and MathML elements are namespaced, so a bare name would not match.
  return el.namespaceURI === el.ownerDocument.documentElement.namespaceURI ? tagOf(el) : `*[local-name()='${tagOf(el)}']`;
}

/** The kind of path browser developer tools copy. */
function positionalCss(target: Element): string {
  const parts = chainOf(target).map((el) => {
    const siblings = childElements(parentOf(el) as Element);
    return siblings.length > 1 ? `${cssIdent(tagOf(el))}:nth-child(${siblings.indexOf(el) + 1})` : cssIdent(tagOf(el));
  });
  return ['body', ...parts.reverse()].join(' > ');
}

function positionalXpath(target: Element): string {
  const parts = chainOf(target).map((el) => {
    const alike = childElements(parentOf(el) as Element).filter((other) => tagOf(other) === tagOf(el));
    return alike.length > 1 ? `${xpathTag(el)}[${alike.indexOf(el) + 1}]` : xpathTag(el);
  });
  return `/html/body/${parts.reverse().join('/')}`;
}
