/*
 * Small DOM helpers.
 *
 * Forms can shadow DOM properties: with <input name="id"> inside a form,
 * form.id is that input. So attributes are always read with getAttribute and
 * children are read from childNodes.
 */

export function normalise(text: string | null | undefined): string {
  return (text ?? '').replace(/\u200b/g, '').replace(/\s+/g, ' ').trim();
}

export function tagOf(el: Element): string {
  return el.localName.toLowerCase();
}

export function childElements(el: Node): Element[] {
  return Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1);
}

export function parentOf(el: Node): Element | null {
  const parent = el.parentNode;
  return parent && parent.nodeType === 1 ? (parent as Element) : null;
}

/** The element and its ancestors, nearest first, stopping before <body>. */
export function chainOf(el: Element): Element[] {
  const chain: Element[] = [];
  let current: Element | null = el;
  while (current && !['body', 'html'].includes(tagOf(current))) {
    chain.push(current);
    current = parentOf(current);
  }
  return chain;
}

export function classesOf(el: Element): string[] {
  return (el.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

/** Position of an element as child indexes from the document element. */
export function pathTo(el: Element): number[] {
  const path: number[] = [];
  let current: Element = el;
  for (let parent = parentOf(current); parent; parent = parentOf(current)) {
    path.unshift(childElements(parent).indexOf(current));
    current = parent;
  }
  return path;
}

export function elementAt(doc: Document, path: readonly number[]): Element | null {
  let current: Element | undefined = doc.documentElement;
  for (const index of path) {
    if (!current) return null;
    current = childElements(current)[index];
  }
  return current ?? null;
}

/** Text nodes with visible words, skipping scripts and styles. */
export function textNodesIn(root: Element): Text[] {
  const out: Text[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      if (/[\p{L}\p{N}]/u.test(node.nodeValue ?? '')) out.push(node as Text);
      return;
    }
    if (node.nodeType !== 1) return;
    if (['script', 'style', 'noscript', 'template'].includes(tagOf(node as Element))) return;
    node.childNodes.forEach(walk);
  };
  walk(root);
  return out;
}

/** One-line description of an element for reports. */
export function describeElement(el: Element): string {
  const tag = tagOf(el);
  const attrs = ['id', 'data-testid', 'class', 'name', 'type', 'aria-label']
    .map((name) => [name, el.getAttribute(name)] as const)
    .filter(([, value]) => value)
    .slice(0, 3)
    .map(([name, value]) => ` ${name}="${shorten(value ?? '', 40)}"`)
    .join('');
  const text = shorten(normalise(el.textContent), 50);
  return `<${tag}${attrs}>${text}`;
}

export function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function cssIdent(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value.charAt(i);
    const code = value.charCodeAt(i);
    const isDigit = code >= 48 && code <= 57;
    const leading = i === 0 || (i === 1 && value.charAt(0) === '-');
    if (code === 0) out += '\ufffd';
    else if (code < 32 || code === 127 || (isDigit && leading)) out += `\\${code.toString(16)} `;
    else if (value === '-') out += '\\-';
    else if (code >= 128 || /[\w-]/.test(ch)) out += ch;
    else out += `\\${ch}`;
  }
  return out;
}

export function cssString(value: string): string {
  return `"${value.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ')}"`;
}

export function xpathString(value: string): string {
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"')) return `"${value}"`;
  return `concat(${value.split("'").map((part) => `'${part}'`).join(`, "'", `)})`;
}
