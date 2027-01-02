import { computeAccessibleName, getRole, isInaccessible } from 'dom-accessibility-api';
import { childElements, normalise, parentOf, tagOf } from './dom.js';
import { flatten } from './flatten.js';
import { queryAcross } from './css.js';
import type { Locator, Step, TextMatch } from './locator.js';
import { containsAcross, elementsAcross, frameDocument, parentAcross, rootsOf } from './tree.js';

/*
 * Stylesheets are never applied, so styles come from the `style` attribute
 * only. The same stub is used in Node and in the browser, which keeps the
 * results of the CLI and the web page the same.
 */
const INLINE_TAGS = new Set(
  'a abbr b bdi bdo button cite code em i img input kbd label mark q s select small span strong sub sup textarea time u var'.split(' '),
);
function inlineStyle(el: Element): CSSStyleDeclaration {
  const style = el.getAttribute('style') ?? '';
  const read = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([\\w-]+)`, 'i').exec(style)?.[1]?.toLowerCase();
  const display = read('display') ?? (INLINE_TAGS.has(tagOf(el)) ? 'inline' : 'block');
  const visibility = read('visibility') ?? 'visible';
  const values: Record<string, string> = { display, visibility };
  return { ...values, getPropertyValue: (name: string) => values[name] ?? '' } as unknown as CSSStyleDeclaration;
}
const a11yOptions = { getComputedStyle: inlineStyle, computedStyleSupportsPseudoElements: false };

/** dom-accessibility-api refuses documents without a window; it never uses the window itself when styles are supplied. */
function allowWithoutWindow(doc: Document) {
  if (!doc.defaultView) Object.defineProperty(doc, 'defaultView', { value: {}, configurable: true });
}

const SKIP_TEXT = new Set(['script', 'noscript', 'style', 'head']);
/** Implicit roles the library leaves out. */
const EXTRA_ROLES: Record<string, string> = {
  blockquote: 'blockquote', caption: 'caption', code: 'code', del: 'deletion', em: 'emphasis', ins: 'insertion',
  p: 'paragraph', search: 'search', strong: 'strong', sub: 'subscript', sup: 'superscript', svg: 'img', time: 'time',
};
/** Children that lose their role when the list or table around them is role="presentation". */
const ROLE_FROM_PARENT: Record<string, string[]> = {
  li: ['ul', 'ol', 'menu'], dt: ['dl'], dd: ['dl'],
  thead: ['table'], tbody: ['table'], tfoot: ['table'], tr: ['table', 'thead', 'tbody', 'tfoot'], td: ['tr'], th: ['tr'],
};

/** Everything in a closed <details> is hidden, apart from its own summary. */
function inClosedDetails(el: Element): boolean {
  for (let child = el, parent = parentOf(el); parent; child = parent, parent = parentOf(parent)) {
    if (tagOf(parent) === 'details' && !parent.hasAttribute('open')) {
      const summary = childElements(parent).find((item) => tagOf(item) === 'summary');
      if (child !== summary) return true;
    }
  }
  return false;
}
const FIELDS = new Set(['input', 'select', 'textarea', 'meter', 'output', 'progress']);
const LABELABLE = new Set(['button', 'meter', 'output', 'progress', 'select', 'textarea', 'input']);

function matches(text: string, match: TextMatch, exact = false): boolean {
  const value = normalise(text);
  if (typeof match !== 'string') return new RegExp(match.regex, match.flags).test(value);
  const wanted = normalise(match);
  return exact ? value === wanted : value.toLowerCase().includes(wanted.toLowerCase());
}

function isButtonInput(el: Element): boolean {
  return tagOf(el) === 'input' && ['submit', 'button', 'reset'].includes((el.getAttribute('type') ?? '').toLowerCase());
}

export interface ResolveOptions {
  /** Attribute read by getByTestId. */
  testIdAttribute?: string;
}

/**
 * Runs locators against one state of a document. Roles and names are cached,
 * so make a new Resolver after changing the document.
 */
export class Resolver {
  private readonly roles = new Map<Element, string | null>();
  private readonly names = new Map<Element, string>();
  private readonly texts = new Map<Element, string>();
  private readonly byRole = new Map<string, Element[]>();
  private readonly frames = new Map<Document, Resolver>();
  /** Set only on pages with shadow roots: the page as it is put together on screen. */
  private readonly flat: Map<Node, Element> | null = null;
  /** Every element in order, for pages with shadow roots, where the DOM cannot compare positions. */
  private readonly order: Map<Element, number> | null = null;
  readonly testIdAttribute: string;

  constructor(readonly doc: Document, private readonly options: ResolveOptions = {}) {
    allowWithoutWindow(doc);
    if (rootsOf(doc).length > 1) {
      const flat = flatten(doc);
      allowWithoutWindow(flat.doc);
      this.flat = flat.copies;
      this.order = new Map(elementsAcross(doc).map((el, i) => [el, i]));
    }
    this.testIdAttribute = options.testIdAttribute ?? 'data-testid';
  }

  /** All matches in document order. Throws when a selector is invalid. */
  find(locator: Locator): Element[] {
    return this.resolve(locator).found;
  }

  /** As find. It also tells how many iframes matched at a step that needs exactly one, when that was more than one. */
  resolve(locator: Locator): { found: Element[]; frames: number } {
    let scope: Element[] | null = null;
    for (const [i, step] of locator.steps.entries()) {
      if (step.kind !== 'frame') {
        scope = this.step(step, scope);
        continue;
      }
      const frames = scope ?? [];
      const rest = { steps: locator.steps.slice(i + 1) };
      const inside = frames.flatMap((frame) => {
        const inner = frameDocument(frame);
        return inner ? [this.within(inner).resolve(rest)] : [];
      });
      return { found: inside.flatMap((one) => one.found), frames: Math.max(frames.length > 1 ? frames.length : 0, ...inside.map((one) => one.frames)) };
    }
    return { found: scope ?? [], frames: 0 };
  }

  /** The resolver for the document of an iframe. */
  within(doc: Document): Resolver {
    if (doc === this.doc) return this;
    let inner = this.frames.get(doc);
    if (!inner) this.frames.set(doc, (inner = new Resolver(doc, this.options)));
    return inner;
  }

  private step(step: Exclude<Step, { kind: 'frame' }>, scope: Element[] | null): Element[] {
    if (step.kind === 'filter') return (scope ?? []).filter((el) => matches(this.text(el), step.hasText));
    if (step.kind === 'nth') {
      const found = (scope ?? []).at(step.index);
      return found ? [found] : [];
    }
    if (!scope) return this.search(step, null);
    const found = new Set(scope.flatMap((root) => this.search(step, root)));
    return this.sort([...found]);
  }

  private sort(elements: Element[]): Element[] {
    const { order } = this;
    return elements.sort((a, b) => (order ? (order.get(a) ?? 0) - (order.get(b) ?? 0) : a.compareDocumentPosition(b) & 4 ? -1 : 1));
  }

  /** querySelectorAll that looks into shadow roots when there are any. */
  query(css: string, root: Element | null = null): Element[] {
    if (!this.order) return Array.from((root ?? this.doc).querySelectorAll(css));
    if (css === '*' && !root) return [...this.order.keys()];
    return this.sort([...queryAcross(this.doc, css)].filter((el) => !root || (el !== root && containsAcross(root, el))));
  }

  private search(step: Exclude<Step, { kind: 'filter' | 'nth' | 'frame' }>, root: Element | null): Element[] {
    switch (step.kind) {
      case 'css':
        return this.query(step.value, root);
      case 'xpath':
        return this.xpath(step.value, root);
      case 'testid':
        return this.query(`[${this.testIdAttribute}]`, root).filter((el) => {
          const value = el.getAttribute(this.testIdAttribute) ?? '';
          return typeof step.id === 'string' ? value === step.id : new RegExp(step.id.regex, step.id.flags).test(value);
        });
      case 'role':
        return this.withRole(step.role).filter(
          (el) =>
            (!root || (root !== el && containsAcross(root, el))) &&
            (step.level === undefined || this.level(el) === step.level) &&
            (step.name === undefined || matches(this.name(el), step.name, step.exact)),
        );
      case 'label':
        return this.query('*', root).filter((el) =>
          this.labels(el).some((label) => matches(label, step.text, step.exact)),
        );
      case 'text':
        return this.query('*', root).filter((el) => !el.closest('head') && this.matchesText(el, step.text, step.exact));
    }
  }

  private xpath(value: string, root: Element | null): Element[] {
    const expression = root && value.startsWith('/') ? `.${value}` : value;
    const result = this.doc.evaluate(expression, root ?? this.doc, null, 7, null);
    const out: Element[] = [];
    for (let i = 0; i < result.snapshotLength; i++) {
      const node = result.snapshotItem(i);
      if (node?.nodeType === 1) out.push(node as Element);
    }
    return out;
  }

  /** Elements with a role that assistive technology can reach. */
  private withRole(role: string): Element[] {
    let found = this.byRole.get(role);
    if (!found) {
      found = this.query('*').filter((el) => this.role(el) === role && !this.hidden(el));
      this.byRole.set(role, found);
    }
    return found;
  }

  /** Out of reach for assistive technology. Content of a host that no slot picks up is not on the page at all. */
  private hidden(el: Element): boolean {
    const shown = this.flat ? this.flat.get(el) : el;
    return !shown || inClosedDetails(shown) || isInaccessible(shown, a11yOptions);
  }

  role(el: Element): string | null {
    let role = this.roles.get(el);
    if (role === undefined) {
      role = this.computeRole(el);
      this.roles.set(el, role);
    }
    return role;
  }

  /** The library's role, plus the rules where Playwright does more. */
  private computeRole(el: Element): string | null {
    const role = getRole(el);
    if (el.getAttribute('role')) return role;
    const tag = tagOf(el);
    const parent = parentOf(el);
    if (parent && ROLE_FROM_PARENT[tag]?.includes(tagOf(parent)) && ['presentation', 'none'].includes(this.role(parent) ?? '')) {
      return 'presentation';
    }
    switch (tag) {
      case 'section':
        return this.name(el) ? 'region' : null;
      case 'form':
        return this.name(el) ? 'form' : null;
      case 'header':
      case 'footer':
        return this.isInside(el, ['article', 'aside', 'main', 'nav', 'section']) ? null : role;
      case 'summary':
        return null;
      case 'th':
        return ['row', 'rowgroup'].includes((el.getAttribute('scope') ?? '').toLowerCase()) ? 'rowheader' : role;
      case 'input': {
        const type = (el.getAttribute('type') ?? '').toLowerCase();
        return type === 'hidden' ? null : type === 'file' ? 'button' : (role ?? 'textbox');
      }
      default:
        return role ?? EXTRA_ROLES[tag] ?? null;
    }
  }

  private isInside(el: Element, tags: string[]): boolean {
    for (let around = parentAcross(el); around; around = parentAcross(around)) if (tags.includes(tagOf(around))) return true;
    return false;
  }

  name(el: Element): string {
    let name = this.names.get(el);
    if (name === undefined) {
      // Names come from what is on screen, apart from form fields: their labels belong to one shadow root.
      const shown = this.flat && !FIELDS.has(tagOf(el)) ? this.flat.get(el) : el;
      name = shown ? normalise(computeAccessibleName(shown, a11yOptions)) : '';
      this.names.set(el, name);
    }
    return name;
  }

  private level(el: Element): number | undefined {
    const explicit = Number(el.getAttribute('aria-level'));
    return explicit || Number(/^h([1-6])$/.exec(tagOf(el))?.[1]) || undefined;
  }

  /** Label texts that getByLabel looks at. */
  labels(el: Element): string[] {
    const refs = (el.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .map((id) => (el.getRootNode() as Document | ShadowRoot).getElementById(id))
      .filter((ref): ref is HTMLElement => ref !== null);
    if (refs.length) return refs.map((ref) => this.text(ref));
    const aria = el.getAttribute('aria-label');
    if (aria?.trim()) return [aria];
    if (!LABELABLE.has(tagOf(el))) return [];
    const labels = (el as HTMLInputElement).labels;
    return labels ? Array.from(labels).map((label) => this.text(label)) : [];
  }

  /** All text in an element, without scripts and styles. */
  private text(el: Element): string {
    let text = this.texts.get(el);
    if (text === undefined) {
      if (SKIP_TEXT.has(tagOf(el))) text = '';
      else if (isButtonInput(el)) text = el.getAttribute('value') ?? '';
      else {
        text = '';
        const add = (node: Node) => {
          if (node.nodeType === 3) text += node.nodeValue ?? '';
          else if (node.nodeType === 1) text += this.text(node as Element);
        };
        el.childNodes.forEach(add);
        el.shadowRoot?.childNodes.forEach(add);
      }
      this.texts.set(el, text);
    }
    return text;
  }

  /** True for the smallest element holding the text, as in Playwright. */
  private matchesText(el: Element, match: TextMatch, exact = false): boolean {
    if (!this.hasText(el, match, exact) || childElements(el).some((child) => this.hasText(child, match, exact))) return false;
    if (!el.shadowRoot) return true;
    let inside = '';
    el.shadowRoot.childNodes.forEach((node) => (inside += node.nodeType === 1 ? this.text(node as Element) : node.nodeType === 3 ? node.nodeValue : ''));
    return !matches(inside, match, exact);
  }

  private hasText(el: Element, match: TextMatch, exact: boolean): boolean {
    if (SKIP_TEXT.has(tagOf(el))) return false;
    return matches(this.text(el), match, exact);
  }
}
