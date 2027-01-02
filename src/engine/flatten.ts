import { frameDocument, isShadowRoot } from './tree.js';

const ID_REFERENCES = ['for', 'aria-labelledby', 'aria-describedby', 'aria-owns', 'aria-controls'];

/**
 * Builds the page as a person sees it: every host holds the content of its
 * shadow root, with slots filled in. Accessible names and hidden content are
 * worked out on this copy. Content that no slot picks up is left out.
 */
export function flatten(doc: Document): { doc: Document; copies: Map<Node, Element> } {
  const copies = new Map<Node, Element>();
  const scopes = new Map<Node, number>([[doc, 0]]);
  const result = doc.cloneNode(false) as Document;

  /** A slot stands for what it was given, or for its own content. That can hold another slot. */
  const fill = (node: Node): Node[] => {
    const root = node.getRootNode();
    if (node.nodeType !== 1 || (node as Element).localName !== 'slot' || !isShadowRoot(root)) return [node];
    const given = assigned(node as Element, root.host);
    return (given.length ? given : Array.from(node.childNodes)).flatMap(fill);
  };
  const children = (el: Element): Node[] => Array.from((el.shadowRoot ?? el).childNodes).flatMap(fill);

  const copy = (node: Node): Node => {
    const made = node.cloneNode(false);
    if (node.nodeType !== 1) return made;
    const el = made as Element;
    copies.set(node, el);
    // Ids count only inside their own shadow root, so they get a prefix per root.
    const root = node.getRootNode();
    const scope = scopes.get(root) ?? scopes.size;
    scopes.set(root, scope);
    if (scope > 0) {
      for (const name of ['id', ...ID_REFERENCES]) {
        const value = el.getAttribute(name);
        if (value) el.setAttribute(name, value.trim().split(/\s+/).map((id) => `s${scope}-${id}`).join(' '));
      }
    }
    if (!frameDocument(node as Element)) for (const child of children(node as Element)) el.append(copy(child));
    return el;
  };
  for (const old of Array.from(result.childNodes)) old.remove();
  result.append(copy(doc.documentElement));
  return { doc: result, copies };
}

function assigned(slot: Element, host: Element): Node[] {
  const name = slot.getAttribute('name') ?? '';
  const root = slot.getRootNode() as ShadowRoot;
  // The first slot of a name takes everything; a second one with that name stays empty.
  const first = Array.from(root.querySelectorAll('slot')).find((other) => (other.getAttribute('name') ?? '') === name);
  if (first !== slot) return [];
  return Array.from(host.childNodes).filter((node) =>
    node.nodeType === 1 ? ((node as Element).getAttribute('slot') ?? '') === name : node.nodeType === 3 && name === '',
  );
}
