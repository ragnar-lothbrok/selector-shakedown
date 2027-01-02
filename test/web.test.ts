import { describe, expect, it } from 'vitest';
import { MAX_FILE, draggedFile, readHtmlFile } from '../web/files.js';
import { MAX_LINK, SHARE_PREFIX, ShareError, decodeTest, encodeTest, makeLink, type SharedTest } from '../web/share.js';

/*
 * The parts of the web page that can run without a browser window: reading a
 * file the user opened or dropped, and packing a test into a link.
 */

const test: SharedTest = {
  sample: null,
  html: '<main><h1>Café menu</h1><button id="order">Order — £4</button></main>',
  target: [1, 0, -1, 1, -2, 1],
  seed: 'my seed',
  runs: 12,
  testId: 'data-qa',
  locators: "#order\ngetByRole('button', { name: 'Order' })",
  rules: '[{ "id": "a", "steps": [{ "action": "wrap", "where": "button" }] }]',
  generate: false,
  off: ['wrap', 'combined'],
};

describe('link to a test', () => {
  it('gives back exactly what went in', async () => {
    expect(await decodeTest(await encodeTest(test))).toEqual(test);
  });
  it('uses only characters that are safe after # and is the same every time', async () => {
    const packed = await encodeTest(test);
    expect(packed).toMatch(/^[\w-]+$/);
    expect(await encodeTest(test)).toBe(packed);
  });
  it('leaves the page out when it is a built-in sample', async () => {
    const withSample = await encodeTest({ ...test, sample: 'shop-listing', html: 'x'.repeat(5000) + Math.random() });
    expect(withSample.length).toBeLessThan(400);
    expect(await decodeTest(withSample)).toMatchObject({ sample: 'shop-listing', html: '' });
  });
  it('builds the link on the address of the tool, replacing an old fragment', async () => {
    const link = await makeLink('https://tool.example/app/?x=1#s=old', test);
    expect(link.startsWith(`https://tool.example/app/?x=1${SHARE_PREFIX}`)).toBe(true);
    expect(link).not.toContain('old');
    expect(await decodeTest(link.split(SHARE_PREFIX)[1]!)).toEqual(test);
  });
  it('makes a much shorter link than the page for ordinary HTML', async () => {
    const html = '<ul>' + Array.from({ length: 300 }, (_, i) => `<li class="card"><h3>Mug ${i}</h3><button class="btn">Add to cart</button></li>`).join('') + '</ul>';
    const link = await makeLink('https://tool.example/', { ...test, html });
    expect(link.length).toBeLessThan(html.length / 4);
  });
  it('refuses to make a link that is too long, and says how long', async () => {
    let noise = '';
    for (let i = 0; i < 12_000; i++) noise += Math.random().toString(36).slice(2);
    await expect(makeLink('https://tool.example/', { ...test, html: noise })).rejects.toThrow(ShareError);
    await expect(makeLink('https://tool.example/', { ...test, html: noise })).rejects.toThrow(`the limit is ${MAX_LINK.toLocaleString('en')}`);
  });

  const pack = async (value: unknown) => {
    const bytes = new TextEncoder().encode(JSON.stringify(value));
    const packed = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    return Buffer.from(packed).toString('base64url');
  };
  const damaged: Array<[string, () => Promise<string>]> = [
    ['characters that do not belong', async () => 'abc def!'],
    ['text that is not compressed data', async () => 'aGVsbG8gd29ybGQ'],
    ['a cut-off link', async () => (await encodeTest(test)).slice(0, 40)],
    ['something that is not an object', () => pack('hello')],
    ['a missing field', () => pack({ v: 1, ...test, seed: undefined })],
    ['runs as text', () => pack({ v: 1, ...test, runs: '12' })],
    ['runs above the limit', () => pack({ v: 1, ...test, runs: 100_000 })],
    ['a target that is not a list of positions', () => pack({ v: 1, ...test, target: [1, -3] })],
    ['switched-off changes that are not a list of ids', () => pack({ v: 1, ...test, off: [1] })],
    ['a target given as text', () => pack({ v: 1, ...test, target: '#order' })],
    ['a seed of absurd length', () => pack({ v: 1, ...test, seed: 's'.repeat(500) })],
  ];
  for (const [name, make] of damaged) {
    it(`refuses ${name}`, async () => {
      await expect(decodeTest(await make())).rejects.toThrow(ShareError);
    });
  }
  it('opens a link made before the newest settings existed', async () => {
    const { generate, off, ...older } = test;
    expect(await decodeTest(await pack({ v: 1, ...older }))).toEqual({ ...older, generate: true, off: [] });
    expect([generate, off]).not.toEqual([true, []]);
  });
  it('says so when the link comes from a newer version', async () => {
    await expect(decodeTest(await pack({ ...test, v: 2 }))).rejects.toThrow(/newer version/);
  });
  it('stops unpacking a link that swells past the size limit', async () => {
    const bomb = await pack({ v: 1, ...test, html: ' '.repeat(5_000_000) });
    expect(bomb.length).toBeLessThan(MAX_LINK);
    await expect(decodeTest(bomb)).rejects.toThrow(/more than the tool accepts/);
  });
});

describe('opening a file', () => {
  const file = (name: string, content: string, type = '') => new File([content], name, { type });

  it('reads an HTML file', async () => {
    expect(await readHtmlFile(file('page.html', '<p>Hello</p>', 'text/html'))).toEqual({ html: '<p>Hello</p>' });
    expect(await readHtmlFile(file('PAGE.HTM', '<p>Hello</p>'))).toEqual({ html: '<p>Hello</p>' });
    expect(await readHtmlFile(file('saved', '<p>Hello</p>', 'text/html'))).toEqual({ html: '<p>Hello</p>' });
  });
  it('refuses other kinds of file by name', async () => {
    expect(await readHtmlFile(file('photo.png', 'x', 'image/png'))).toEqual({ error: expect.stringContaining('photo.png does not look like an HTML file') });
    expect(await readHtmlFile(file('report.pdf', 'x'))).toHaveProperty('error');
  });
  it('refuses a file over the size limit without reading it', async () => {
    let read = false;
    const big = { name: 'big.html', type: 'text/html', size: MAX_FILE + 1, text: async () => { read = true; return ''; } };
    expect(await readHtmlFile(big)).toEqual({ error: expect.stringContaining('over 2 MB') });
    expect(read).toBe(false);
  });
  it('refuses an empty file and a binary file with an HTML name', async () => {
    expect(await readHtmlFile(file('empty.html', '  \n'))).toEqual({ error: 'empty.html is empty.' });
    expect(await readHtmlFile(file('odd.html', 'ab\u0000cd'))).toEqual({ error: 'odd.html is not a text file.' });
  });
  it('takes the first file of a drop, and nothing when no file is dragged', () => {
    const first = file('a.html', 'a');
    expect(draggedFile({ files: [first, file('b.html', 'b')] as unknown as FileList })).toBe(first);
    expect(draggedFile({ files: [] as unknown as FileList })).toBeNull();
    expect(draggedFile(null)).toBeNull();
  });
});
