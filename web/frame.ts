import DOMPurify from 'dompurify';
import { elementAt } from '../src/engine/dom.js';

export interface LoadedPage {
  doc: Document;
  /** Names of tags and attributes that were taken out. */
  removed: string[];
}

const EXPECTED = new Set(['#comment', 'meta', 'title', 'link', 'head', 'html', 'body']);

/** Cleans pasted HTML and parses it into a document that is never shown or run. */
export function loadPage(html: string): LoadedPage {
  const clean = DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: true,
    // Names such as name="title" are kept: the page has no scripts to confuse,
    // and dropping them would change the results.
    SANITIZE_DOM: false,
    CUSTOM_ELEMENT_HANDLING: {
      tagNameCheck: /^[a-z][a-z0-9._]*-[a-z0-9._-]*$/,
      attributeNameCheck: /^(?!on)[a-z][\w-]*$/i,
      allowCustomizedBuiltInElements: false,
    },
  });
  const removed = new Set<string>();
  for (const item of DOMPurify.removed) {
    const name = 'element' in item ? item.element.nodeName.toLowerCase() : item.attribute?.name;
    if (name && !EXPECTED.has(name)) removed.add('element' in item ? `<${name}>` : name);
  }
  return { doc: new DOMParser().parseFromString(clean, 'text/html'), removed: [...removed] };
}

export type Mark = 'target' | 'found';

const SHELL = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"></head><body></body></html>`;
const MARKS = `
  [data-shakedown-mark="target"] { outline: 3px solid #0a7d5f !important; outline-offset: 2px !important; }
  [data-shakedown-mark="found"] { outline: 3px dashed #d8340f !important; outline-offset: 2px !important; }
  [data-shakedown-hover] { outline: 2px solid #c98b14 !important; outline-offset: 1px !important; }`;

/**
 * A sandboxed frame without scripts that shows a copy of a page. The sandbox
 * grants allow-same-origin and nothing else: this page needs it to fill the
 * frame and to read clicks. It is safe only because scripts stay off, so never
 * add allow-scripts next to it.
 */
export class PageFrame {
  private ready: Promise<Document>;

  constructor(private readonly frame: HTMLIFrameElement) {
    this.ready = new Promise((resolve) => {
      frame.addEventListener('load', () => resolve(frame.contentDocument as Document), { once: true });
      frame.srcdoc = SHELL;
    });
    void this.ready.then((view) => {
      // Links must not navigate the frame, so clicks are stopped before anything else.
      for (const type of ['click', 'auxclick', 'submit']) view.addEventListener(type, (event) => event.preventDefault(), true);
    });
  }

  /** The nodes are copied, not parsed again, so positions match the page being tested. */
  async show(page: Document): Promise<void> {
    const view = await this.ready;
    view.querySelectorAll('head > style').forEach((el) => el.remove());
    page.querySelectorAll('head > style').forEach((el) => view.head.append(view.importNode(el, true)));
    const marks = view.createElement('style');
    marks.textContent = MARKS;
    view.head.append(marks);
    view.body.replaceWith(view.importNode(page.body, true));
    view.defaultView?.scrollTo(0, 0);
  }

  async mark(marks: Array<{ path: number[]; as: Mark }>, scroll: boolean): Promise<void> {
    const view = await this.ready;
    view.querySelectorAll('[data-shakedown-mark]').forEach((el) => el.removeAttribute('data-shakedown-mark'));
    for (const { path, as } of marks) elementAt(view, path)?.setAttribute('data-shakedown-mark', as);
    const first = marks[0] && elementAt(view, marks[0].path);
    // scrollIntoView would also move the page around the frame.
    const inner = view.defaultView;
    if (scroll && first && inner) {
      const box = first.getBoundingClientRect();
      inner.scrollTo(0, inner.scrollY + box.top - (inner.innerHeight - box.height) / 2);
    }
  }

  /** Files dragged over the frame would otherwise open in it. They are handed to the page. */
  async onFileDrag(over: (event: DragEvent) => void, drop: (event: DragEvent) => void): Promise<void> {
    const view = await this.ready;
    view.addEventListener('dragover', over);
    view.addEventListener('drop', drop);
  }

  async onPick(handler: (el: Element) => void): Promise<void> {
    const view = await this.ready;
    const elementOf = (event: Event) => {
      const el = event.target as Node | null;
      return el?.nodeType === 1 && view.body.contains(el) && el !== view.body ? (el as Element) : null;
    };
    view.addEventListener('mouseover', (event) => {
      view.querySelectorAll('[data-shakedown-hover]').forEach((el) => el.removeAttribute('data-shakedown-hover'));
      elementOf(event)?.setAttribute('data-shakedown-hover', '');
    });
    view.documentElement.addEventListener('mouseleave', () => {
      view.querySelectorAll('[data-shakedown-hover]').forEach((el) => el.removeAttribute('data-shakedown-hover'));
    });
    view.addEventListener('click', (event) => {
      const el = elementOf(event);
      if (el) handler(el);
    });
  }
}
