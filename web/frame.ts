import DOMPurify from 'dompurify';
import { elementAt } from '../src/engine/dom.js';
import { openPage } from '../src/engine/index.js';
import { allRoots, carryOver, frameDocument, setFrameDocument } from '../src/engine/tree.js';

export interface LoadedPage {
  doc: Document;
  /** Names of tags and attributes that were taken out. */
  removed: string[];
  /** Iframes whose content is not in the HTML, so that nothing in them can be tested. */
  emptyFrames: number;
}

const EXPECTED = new Set(['#comment', 'meta', 'title', 'link', 'head', 'html', 'body']);
const NESTED = 'data-shakedown-nested';
const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

/** Runs the cleaner over one piece of HTML. Pages inside it must have been taken out before. */
function clean(html: string, whole: boolean, removed: Set<string>): string {
  const result = DOMPurify.sanitize(html, {
    WHOLE_DOCUMENT: whole,
    // Keeps a <style> at the start of a shadow root where it is.
    FORCE_BODY: !whole,
    // Names such as name="title" are kept: the page has no scripts to confuse,
    // and dropping them would change the results.
    SANITIZE_DOM: false,
    // The iframe itself stays, because locators need it. It is never put on screen as it is.
    ADD_TAGS: ['iframe'],
    CUSTOM_ELEMENT_HANDLING: {
      tagNameCheck: /^[a-z][a-z0-9._]*-[a-z0-9._-]*$/,
      attributeNameCheck: /^(?!on)[a-z][\w-]*$/i,
      allowCustomizedBuiltInElements: false,
    },
  });
  for (const item of DOMPurify.removed) {
    const name = 'element' in item ? item.element.nodeName.toLowerCase() : item.attribute?.name;
    // <remove> is the cleaner's own placeholder for FORCE_BODY.
    if (name && !EXPECTED.has(name) && (whole || name !== 'remove')) removed.add('element' in item ? `<${name}>` : name);
  }
  return result;
}

/**
 * Cleans a page. Shadow roots and iframes are written inside attributes and
 * templates, where the cleaner does not look, so each is taken out, cleaned
 * as a page of its own and put back.
 */
function cleanPage(html: string, whole: boolean, removed: Set<string>): string {
  const raw = parse(whole ? html : `<body>${html}</body>`);
  raw.querySelectorAll(`[${NESTED}]`).forEach((el) => el.removeAttribute(NESTED));
  const inner: string[] = [];
  const take = (el: Element, content: string) => void el.setAttribute(NESTED, String(inner.push(content) - 1));
  raw.querySelectorAll<HTMLTemplateElement>('template[shadowrootmode]').forEach((template) => {
    const open = template.getAttribute('shadowrootmode')?.toLowerCase() === 'open';
    take(template, open ? cleanPage(template.innerHTML, false, removed) : '');
    template.innerHTML = '';
    template.removeAttribute('shadowrootmode');
  });
  raw.querySelectorAll('iframe[srcdoc]').forEach((frame) => {
    take(frame, cleanPage(frame.getAttribute('srcdoc') ?? '', true, removed));
    frame.removeAttribute('srcdoc');
  });
  const doctype = raw.doctype ? '<!doctype html>' : '';
  const result = parse(whole ? clean(doctype + raw.documentElement.outerHTML, true, removed) : `<body>${clean(raw.body.innerHTML, false, removed)}</body>`);
  result.querySelectorAll(`[${NESTED}]`).forEach((el) => {
    const content = inner[Number(el.getAttribute(NESTED))] ?? '';
    el.removeAttribute(NESTED);
    if (el.localName === 'iframe') el.setAttribute('srcdoc', content);
    else if (el.localName === 'template') {
      el.setAttribute('shadowrootmode', 'open');
      el.innerHTML = content;
    }
  });
  return whole ? doctype + result.documentElement.outerHTML : result.body.innerHTML;
}

/** Cleans pasted HTML and parses it into a document that is never shown or run. */
export function loadPage(html: string): LoadedPage {
  const removed = new Set<string>();
  const doc = openPage(parse(cleanPage(html, true, removed)), parse);
  const emptyFrames = allRoots(doc).flatMap((root) => Array.from(root.querySelectorAll('iframe'))).filter((frame) => !frameDocument(frame)).length;
  return { doc, removed: [...removed], emptyFrames };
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
  /** What to set up in every document on show: the frame's own and those of iframes in the page. */
  private readonly setUp: Array<(view: Document) => void> = [];

  constructor(private readonly frame: HTMLIFrameElement) {
    this.ready = new Promise((resolve) => {
      frame.addEventListener('load', () => resolve(frame.contentDocument as Document), { once: true });
      frame.srcdoc = SHELL;
    });
    void this.forEveryDocument((view) => {
      // Links must not navigate the frame, so clicks are stopped before anything else.
      for (const type of ['click', 'auxclick', 'submit']) view.addEventListener(type, (event) => event.preventDefault(), true);
    });
  }

  private async forEveryDocument(action: (view: Document) => void): Promise<void> {
    this.setUp.push(action);
    action(await this.ready);
  }

  /** The nodes are copied, not parsed again, so positions match the page being tested. */
  async show(page: Document): Promise<void> {
    const view = await this.ready;
    this.fill(view, page);
    view.defaultView?.scrollTo(0, 0);
  }

  private fill(view: Document, page: Document) {
    view.querySelectorAll('head > style').forEach((el) => el.remove());
    page.querySelectorAll('head > style').forEach((el) => view.head.append(view.importNode(el, true)));
    addMarks(view.head);
    const body = view.importNode(page.body, true);
    // An iframe would load its src. Here it only ever shows what the tested page holds.
    const inert = (root: ParentNode) => root.querySelectorAll('iframe').forEach((frame) => ['src', 'srcdoc'].forEach((name) => frame.removeAttribute(name)));
    inert(body);
    view.body.replaceWith(body);
    const frames: Array<[HTMLIFrameElement, Document]> = [];
    carryOver(page.body, body, (frame, inner) => frames.push([frame as HTMLIFrameElement, inner]));
    for (const root of allRoots(view)) {
      if (root.nodeType !== 11) continue;
      inert(root);
      addMarks(root as ShadowRoot);
    }
    for (const [frame, inner] of frames) {
      const show = () => {
        const inside = frame.contentDocument;
        if (!inside || frameDocument(frame) === inside) return;
        setFrameDocument(frame, inside);
        for (const action of this.setUp) action(inside);
        this.fill(inside, inner);
      };
      show();
      // Some browsers swap the empty document for a new one once the iframe has loaded.
      frame.addEventListener('load', show);
    }
  }

  async mark(marks: Array<{ path: number[]; as: Mark }>, scroll: boolean): Promise<void> {
    const view = await this.ready;
    unmark(view, 'data-shakedown-mark');
    for (const { path, as } of marks) elementAt(view, path)?.setAttribute('data-shakedown-mark', as);
    const first = marks[0] && elementAt(view, marks[0].path);
    // scrollIntoView would also move the page around the frame.
    const inner = view.defaultView;
    if (scroll && first && inner) {
      const box = first.getBoundingClientRect();
      let top = box.top;
      for (let around = first.ownerDocument.defaultView?.frameElement; around && around !== this.frame; around = around.ownerDocument.defaultView?.frameElement) {
        top += around.getBoundingClientRect().top;
      }
      inner.scrollTo(0, inner.scrollY + top - (inner.innerHeight - box.height) / 2);
    }
  }

  /** Files dragged over the frame would otherwise open in it. They are handed to the page. */
  async onFileDrag(over: (event: DragEvent) => void, drop: (event: DragEvent) => void): Promise<void> {
    await this.forEveryDocument((view) => {
      view.addEventListener('dragover', over);
      view.addEventListener('drop', drop);
    });
  }

  async onPick(handler: (el: Element) => void): Promise<void> {
    const top = await this.ready;
    await this.forEveryDocument((view) => {
      const elementOf = (event: Event) => {
        // The first entry is the real element. event.target stops at the host of a shadow root.
        const el = event.composedPath()[0] as Node | undefined;
        return el?.nodeType === 1 && el !== view.body && el !== view.documentElement ? (el as Element) : null;
      };
      view.addEventListener('mouseover', (event) => {
        unmark(top, 'data-shakedown-hover');
        elementOf(event)?.setAttribute('data-shakedown-hover', '');
      });
      view.documentElement.addEventListener('mouseleave', () => unmark(top, 'data-shakedown-hover'));
      view.addEventListener('click', (event) => {
        const el = elementOf(event);
        if (el) handler(el);
      });
    });
  }
}

function addMarks(to: Node & ParentNode) {
  const marks = (to.ownerDocument as Document).createElement('style');
  marks.textContent = MARKS;
  to.append(marks);
}

function unmark(view: Document, name: string) {
  for (const root of allRoots(view)) root.querySelectorAll(`[${name}]`).forEach((el) => el.removeAttribute(name));
}
