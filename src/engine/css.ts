import { parentAcross, rootsOf } from './tree.js';

/*
 * CSS that looks into shadow roots, the way Playwright does it: "my-card button"
 * finds a button in the shadow root of my-card. The browser's own
 * querySelectorAll stops at the edge, so only the steps between elements
 * (space, >, +, ~) are done here. Each part in between is still matched by
 * the DOM itself.
 */

interface Part {
  css: string;
  /** How this part hangs on the one before it. */
  link: ' ' | '>' | '+' | '~' | '';
}

/** Splits "a > b c, d" into [[a, > b, c], [d]]. Brackets, quotes and escapes are kept whole. */
export function splitSelector(selector: string): Part[][] {
  const lists: Part[][] = [[]];
  let css = '';
  let link: Part['link'] = '';
  let depth = 0;
  let quote = '';
  const finish = () => {
    if (css) (lists.at(-1) as Part[]).push({ css, link });
    if (css) link = ' ';
    css = '';
  };
  for (let i = 0; i < selector.length; i++) {
    const ch = selector.charAt(i);
    if (ch === '\\') {
      // A hex escape owns the one space after it.
      const escaped = /^\\(?:[0-9a-f]{1,6}\s?|[^])/i.exec(selector.slice(i))?.[0] ?? ch;
      css += escaped;
      i += escaped.length - 1;
    } else if (quote) {
      css += ch;
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      css += ch;
      quote = ch;
    } else if (ch === '(' || ch === '[') {
      css += ch;
      depth++;
    } else if (ch === ')' || ch === ']') {
      css += ch;
      depth--;
    } else if (depth > 0) {
      css += ch;
    } else if (ch === ',') {
      finish();
      lists.push([]);
      link = '';
    } else if (/\s/.test(ch)) {
      finish();
    } else if (ch === '>' || ch === '+' || ch === '~') {
      finish();
      link = ch;
    } else {
      css += ch;
    }
  }
  finish();
  return lists;
}

/** All elements of one document that match, in no particular order. Throws like querySelectorAll on a bad selector. */
export function queryAcross(doc: Document, selector: string): Set<Element> {
  doc.querySelectorAll(selector); // reports mistakes in the selector
  const roots = rootsOf(doc);
  const known = new Map<string, Set<Element>>();
  const having = (css: string) => {
    let found = known.get(css);
    if (!found) known.set(css, (found = new Set(roots.flatMap((root) => Array.from(root.querySelectorAll(css))))));
    return found;
  };
  const fits = (el: Element, parts: Part[], at: number): boolean => {
    if (!having((parts[at] as Part).css).has(el)) return false;
    if (at === 0) return true;
    const { link } = parts[at] as Part;
    const sideways = link === '+' || link === '~';
    const next = (from: Element) => (sideways ? from.previousElementSibling : parentAcross(from));
    for (let other = next(el); other; other = next(other)) {
      if (fits(other, parts, at - 1)) return true;
      if (link === '>' || link === '+') return false;
    }
    return false;
  };
  const out = new Set<Element>();
  for (const parts of splitSelector(selector)) {
    const last = parts.at(-1);
    if (last) for (const el of having(last.css)) if (fits(el, parts, parts.length - 1)) out.add(el);
  }
  return out;
}
