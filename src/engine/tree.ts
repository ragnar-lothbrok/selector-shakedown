import { tagOf } from './dom.js';

/*
 * A page can hold pages inside it: shadow roots and iframes. Shadow roots are
 * real ones. The document of an iframe is kept next to its element, because
 * nothing is ever loaded into the iframe itself.
 */

const frameDocuments = new WeakMap<Element, Document>();
const frameElements = new WeakMap<Document, Element>();

export function setFrameDocument(frame: Element, doc: Document): void {
  frameDocuments.set(frame, doc);
  frameElements.set(doc, frame);
}
export const frameDocument = (el: Element): Document | null => frameDocuments.get(el) ?? null;
/** The iframe that holds a document, or null for the page itself. */
export const frameOf = (doc: Document): Element | null => frameElements.get(doc) ?? null;

export const isShadowRoot = (node: Node | null): node is ShadowRoot => node?.nodeType === 11 && 'host' in node;

/** The element or shadow root that holds a node. */
export function containerOf(node: Node): Element | ShadowRoot | null {
  const parent = node.parentNode;
  return parent?.nodeType === 1 ? (parent as Element) : isShadowRoot(parent) ? parent : null;
}

/** The element around a node. From the top of a shadow root this is its host. Stops at the edge of a document. */
export function parentAcross(node: Node): Element | null {
  const container = containerOf(node);
  return isShadowRoot(container) ? container.host : container;
}

/** Like contains, but it also looks inside shadow roots and iframes. */
export function containsAcross(outer: Node, inner: Node): boolean {
  for (let node: Node | null = inner; node; ) {
    if (outer.contains(node)) return true;
    const root: Node = node.getRootNode();
    node = isShadowRoot(root) ? root.host : root.nodeType === 9 ? frameOf(root as Document) : null;
  }
  return false;
}

/** The roots of one document: the document itself, then every shadow root in it, at any depth. */
export function rootsOf(root: ParentNode): ParentNode[] {
  const roots: ParentNode[] = [root];
  for (const one of roots) one.querySelectorAll('*').forEach((el) => el.shadowRoot && roots.push(el.shadowRoot));
  return roots;
}

/** A document, its shadow roots, and the same for every iframe in it. */
export function allRoots(doc: Document): ParentNode[] {
  return rootsOf(doc).flatMap((root) => [
    root,
    ...Array.from(root.querySelectorAll('iframe')).flatMap((frame) => {
      const inner = frameDocument(frame);
      return inner ? allRoots(inner) : [];
    }),
  ]);
}

export const queryEverywhere = (doc: Document, css: string): Element[] =>
  allRoots(doc).flatMap((root) => Array.from(root.querySelectorAll(css)));

/** Every element under a node in the order Playwright uses: first one whole root, then the shadow roots found in it. */
export function elementsAcross(from: Document | Element | ShadowRoot): Element[] {
  const own = 'shadowRoot' in from && from.shadowRoot ? elementsAcross(from.shadowRoot) : [];
  const here = Array.from(from.querySelectorAll('*'));
  return [...own, ...here, ...here.flatMap((el) => (el.shadowRoot ? elementsAcross(el.shadowRoot) : []))];
}

/** cloneNode(true) that also copies shadow roots and the documents of iframes. */
export function cloneAcross<T extends Node>(node: T): T {
  const copy = node.cloneNode(true) as T;
  carryOver(node, copy);
  return copy;
}

/** Gives a copied tree the shadow roots and iframe documents of the tree it was copied from. */
export function carryOver(from: Node, to: Node, makeFrame: (frame: Element, inner: Document) => void = (frame, inner) => setFrameDocument(frame, cloneAcross(inner))) {
  const all = (node: Node) => [...(node.nodeType === 1 ? [node as Element] : []), ...Array.from((node as Element).querySelectorAll('*'))];
  const copies = all(to);
  all(from).forEach((el, i) => {
    const copy = copies[i] as Element;
    if (el.shadowRoot) {
      const shadow = copy.shadowRoot ?? copy.attachShadow({ mode: 'open' });
      shadow.replaceChildren(...Array.from(el.shadowRoot.childNodes, (child) => shadow.ownerDocument.importNode(child, true)));
      carryOver(el.shadowRoot, shadow, makeFrame);
    }
    const inner = frameDocument(el);
    if (inner) makeFrame(copy, inner);
  });
}

/**
 * Turns the written form of nested pages into the real thing:
 * <template shadowrootmode="open"> becomes a shadow root and the srcdoc of an
 * iframe becomes a document. Call it once on a freshly parsed page.
 * A closed shadow root is dropped, because no locator can see into one.
 */
export function openPage(doc: Document, parse: (html: string) => Document): Document {
  const attach = (root: ParentNode) => {
    for (const template of Array.from(root.querySelectorAll<HTMLTemplateElement>('template[shadowrootmode]'))) {
      const host = template.parentNode?.nodeType === 1 ? (template.parentNode as Element) : null;
      const open = template.getAttribute('shadowrootmode')?.toLowerCase() === 'open';
      if (!host || host.shadowRoot) continue;
      if (open) {
        let shadow: ShadowRoot;
        try {
          shadow = host.attachShadow({ mode: 'open' });
        } catch {
          continue; // not an element that can have one; browsers leave the template alone too
        }
        shadow.append(template.content);
        attach(shadow);
      }
      template.remove();
    }
  };
  attach(doc);
  for (const root of rootsOf(doc)) {
    root.querySelectorAll('iframe[srcdoc]').forEach((frame) => {
      if (!frameDocument(frame)) setFrameDocument(frame, openPage(parse(frame.getAttribute('srcdoc') ?? ''), parse));
    });
  }
  return doc;
}

/** The reverse of openPage: one HTML text that holds the shadow roots and iframes. */
export function pageHtml(doc: Document): string {
  const plain = (node: Node): Node => {
    const copy = node.cloneNode(false);
    if (node.nodeType !== 1) return copy;
    const el = node as Element;
    const inner = frameDocument(el);
    if (inner) (copy as Element).setAttribute('srcdoc', pageHtml(inner));
    if (el.shadowRoot) {
      const template = el.ownerDocument.createElement('template');
      template.setAttribute('shadowrootmode', 'open');
      template.content.append(...Array.from(el.shadowRoot.childNodes, plain));
      copy.appendChild(template);
    }
    if (tagOf(el) === 'template') (copy as HTMLTemplateElement).content.append((el as HTMLTemplateElement).content.cloneNode(true));
    el.childNodes.forEach((child) => copy.appendChild(plain(child)));
    return copy;
  };
  return `${doc.doctype ? '<!doctype html>' : ''}${(plain(doc.documentElement) as Element).outerHTML}`;
}
