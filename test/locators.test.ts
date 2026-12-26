import { describe, expect, it } from 'vitest';
import { LocatorSyntaxError, formatLocator, parseLocator } from '../src/engine/index.js';
import { find, page } from './helpers.js';

describe('parseLocator', () => {
  it.each([
    ['.card > button', '.card > button'],
    ['css=.a', '.a'],
    ['//button[1]', '//button[1]'],
    ['xpath=//a', '//a'],
    ["page.getByRole('button', { name: 'Save' })", "getByRole('button', { name: 'Save' })"],
    ['getByRole("button", {name: /save (now|later)/i, exact: true})', "getByRole('button', { name: /save (now|later)/i, exact: true })"],
    ["await page.getByLabel('Email', { exact: true });", "getByLabel('Email', { exact: true })"],
    ["getByText('It\\'s here')", "getByText('It\\'s here')"],
    ["getByRole('listitem').filter({ hasText: 'Blue' }).getByRole('button').nth(1)", "getByRole('listitem').filter({ hasText: 'Blue' }).getByRole('button').nth(1)"],
    ["locator('#a').getByTestId('b').first()", "locator('#a').getByTestId('b').first()"],
  ])('reads %s', (input, output) => {
    expect(formatLocator(parseLocator(input))).toBe(output);
    expect(formatLocator(parseLocator(output))).toBe(output);
  });
  it.each(['', "getByRole('button'", "getByRole('button', { pressed: true })", "getByRole(name)", "getByAltText('x')", "getByText('a').click()", 'getByText(/(/)'])(
    'explains what is wrong with %j', (input) => expect(() => parseLocator(input)).toThrow(LocatorSyntaxError),
  );
});

describe('matching', () => {
  const ids = (html: string, locator: string) => find(page(html), locator).map((el) => el.id);

  it('getByRole uses implicit roles, names and hidden state', () => {
    const html = `<button id="a">Save draft</button><div role="button" id="b" aria-label="Save"></div>
      <button id="c" hidden>Save</button><button id="d" style="display: none">Save</button><div aria-hidden="true"><button id="e">Save</button></div><a id="f">Save</a>`;
    expect(ids(html, "getByRole('button', { name: 'save' })")).toEqual(['a', 'b']);
    expect(ids(html, "getByRole('button', { name: 'Save', exact: true })")).toEqual(['b']);
    expect(ids(html, "getByRole('button', { name: /^save d/i })")).toEqual(['a']);
    expect(ids(html, "getByRole('link')")).toEqual([]);
  });
  it('getByRole reads heading levels', () => {
    expect(ids('<h1 id="a">x</h1><h2 id="b">x</h2>', "getByRole('heading', { level: 2 })")).toEqual(['b']);
  });
  it('getByRole follows Playwright where the library stops', () => {
    const html = `<head><title>Pay</title></head><section id="a"></section><section id="b" aria-label="Pay"></section><p id="c">Pay</p>
      <input type="date" id="d"><input type="password" id="e"><input type="hidden" id="f"><svg id="g"></svg>
      <details><summary id="h">More</summary><button id="i">Pay</button></details><details open><button id="j">Pay</button></details>
      <article><header id="k">x</header></article><header id="l">x</header>`;
    expect(ids(html, "getByRole('region')")).toEqual(['b']);
    expect(ids(html, "getByRole('paragraph')")).toEqual(['c']);
    expect(ids(html, "getByRole('textbox')")).toEqual(['d', 'e']);
    expect(ids(html, "getByRole('img')")).toEqual(['g']);
    expect(ids(html, "getByRole('button')")).toEqual(['j']);
    expect(ids(html, "getByRole('banner')")).toEqual(['l']);
    expect(ids(html, "getByText('Pay')")).toEqual(['c', 'i', 'j']);
  });
  it('getByLabel covers label, aria-label and aria-labelledby', () => {
    const html = `<label for="a">Email</label><input id="a"><label>Email <input id="b"></label><input id="c" aria-label="Work email">
      <span id="t">Email</span><input id="d" aria-labelledby="t"><p id="e">Email</p>`;
    expect(ids(html, "getByLabel('email')")).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(html, "getByLabel('Email', { exact: true })")).toEqual(['a', 'b', 'd']);
  });
  it('getByText finds the smallest element and reads button values', () => {
    const html = '<div id="a"><p id="b">Hello <b id="c">big</b> world</p></div><input type="submit" id="d" value="Hello">';
    expect(ids(html, "getByText('hello')")).toEqual(['b', 'd']);
    expect(ids(html, "getByText('big')")).toEqual(['c']);
    expect(ids(html, "getByText('world', { exact: true })")).toEqual([]);
    expect(ids(html, "getByText('Hello big world', { exact: true })")).toEqual(['b']);
    expect(ids(html, "getByText('Hello', { exact: true })")).toEqual(['d']);
  });
  it('chains search inside earlier results', () => {
    const html = '<ul><li>Red <button id="a">Buy</button></li><li>Blue <button id="b">Buy</button></li></ul>';
    expect(ids(html, "getByRole('listitem').filter({ hasText: 'blue' }).getByRole('button')")).toEqual(['b']);
    expect(ids(html, "locator('li').locator('//button').last()")).toEqual(['b']);
  });
  it('is not confused by form fields named after DOM properties', () => {
    const html = '<form id="f"><input name="id"><input name="children"><input name="title" id="t"></form>';
    expect(ids(html, 'form input[name="title"]')).toEqual(['t']);
    expect(ids(html, "getByRole('textbox')")).toHaveLength(3);
  });
});
