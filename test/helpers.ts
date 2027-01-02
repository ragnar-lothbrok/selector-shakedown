import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { MUTATIONS, createRng, openPage, parseLocator, Resolver, type Mutation } from '../src/engine/index.js';

export function page(html: string): Document {
  const parse = (text: string) => new JSDOM(text).window.document;
  return openPage(parse(html), parse);
}

const files = new Map<string, string>();

/** A fresh copy of a sample page. The file is read once. */
export function example(name: string): Document {
  let html = files.get(name);
  if (html === undefined) {
    html = readFileSync(new URL(`../examples/${name}.html`, import.meta.url), 'utf8');
    files.set(name, html);
  }
  return page(html);
}

export function one(doc: Document, css: string): Element {
  const el = doc.querySelector(css);
  if (!el) throw new Error(`No element for ${css}`);
  return el;
}

export function find(doc: Document, locator: string): Element[] {
  return new Resolver(doc).find(parseLocator(locator));
}

export function mutation(id: string): Mutation {
  const found = MUTATIONS.find((m) => m.id === id);
  if (!found) throw new Error(id);
  return found;
}

/** Applies a mutation with many seeds, each on a fresh page. */
export function* applyMany(id: string, html: string, css: string, seeds = 40) {
  for (let i = 0; i < seeds; i++) {
    const doc = page(html);
    const target = one(doc, css);
    const change = mutation(id).apply({ doc, target, rng: createRng(`test:${i}`) });
    yield { doc, target, change };
  }
}
