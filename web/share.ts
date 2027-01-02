/*
 * A test as a link. Everything sits in the part of the address after #,
 * which browsers keep to themselves: it is not sent to the server.
 */

import { MAX_RUNS } from '../src/engine/index.js';

export const SHARE_PREFIX = '#s=';
/** Longer links get cut off by chat and mail tools, so none is made. */
export const MAX_LINK = 60_000;
const MAX_HTML = 2_000_000;
const MAX_INFLATED = MAX_HTML + 200_000;

export class ShareError extends Error {}

export interface SharedTest {
  /** Name of a built-in sample page, or null when html holds a page of the user's own. */
  sample: string | null;
  html: string;
  /** Position of the target as child indexes from the document element. */
  target: number[] | null;
  seed: string;
  runs: number;
  testId: string;
  /** The user's own locators, one per line. */
  locators: string;
  /** The user's own change rules, as they typed them. */
  rules: string;
  /** Whether suggested locators are tested too. */
  generate: boolean;
  /** Ids of the built-in changes that are switched off. */
  off: string[];
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  if (!/^[\w-]+$/.test(text)) throw new ShareError('This link is damaged.');
  let binary: string;
  try {
    binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    throw new ShareError('This link is damaged.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Runs bytes through a (de)compression stream and stops once the result grows past the limit. */
async function pipe(bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array> {
  const reader = new Blob([bytes]).stream().pipeThrough(through).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new ShareError('This link holds more than the tool accepts.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** Packs a test into the text that goes after "#s=". */
export async function encodeTest(test: SharedTest): Promise<string> {
  const json = JSON.stringify({ v: 1, ...test, html: test.sample ? '' : test.html });
  const packed = await pipe(new TextEncoder().encode(json), new CompressionStream('deflate-raw'), Infinity);
  return toBase64Url(packed);
}

/** Builds the whole link, or throws ShareError when it would be too long to pass around. */
export async function makeLink(base: string, test: SharedTest): Promise<string> {
  const link = `${base.replace(/#.*$/, '')}${SHARE_PREFIX}${await encodeTest(test)}`;
  if (link.length > MAX_LINK) {
    throw new ShareError(`This page makes a link of ${link.length.toLocaleString('en')} characters, and the limit is ${MAX_LINK.toLocaleString('en')}. Cut the HTML down to the part around your element.`);
  }
  return link;
}

const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;

/** Reads the text after "#s=" back into a test. Everything in it is checked, since anyone can write a link. */
export async function decodeTest(text: string): Promise<SharedTest> {
  let raw: unknown;
  try {
    const bytes = await pipe(fromBase64Url(text), new DecompressionStream('deflate-raw'), MAX_INFLATED);
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (error) {
    if (error instanceof ShareError) throw error;
    throw new ShareError('This link is damaged.');
  }
  if (typeof raw !== 'object' || raw === null) throw new ShareError('This link is damaged.');
  // Links made before these two settings existed do not have them.
  const { v, sample, html, target, seed, runs, testId, locators, rules, generate = true, off = [] } = raw as Record<string, unknown>;
  if (v !== 1) throw new ShareError('This link was made by a newer version of the tool.');
  const ok =
    (sample === null || isText(sample, 40)) && isText(html, MAX_HTML) && isText(seed, 200) && isText(testId, 100) &&
    isText(locators, 20_000) && isText(rules, 50_000) &&
    typeof runs === 'number' && Number.isInteger(runs) && runs >= 1 && runs <= MAX_RUNS &&
    typeof generate === 'boolean' && Array.isArray(off) && off.length <= 50 && off.every((id) => isText(id, 40)) &&
    (target === null || (Array.isArray(target) && target.length <= 500 && target.every((n) => Number.isInteger(n) && n >= -2) /* -1 and -2 step into a shadow root or an iframe */));
  if (!ok) throw new ShareError('This link is damaged.');
  return { sample, html, target, seed, runs, testId, locators, rules, generate, off } as SharedTest;
}
