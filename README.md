# Selector Shakedown

Find out which selectors survive page changes, and which ones quietly pick the wrong element.

**[Try it in your browser](https://ragnar-lothbrok.github.io/selector-shakedown/)**

Plenty of tools will write a selector for you. This one tries to break it. You pick an element, and the tool makes many changed copies of the page: new class hashes, extra wrappers, reordered cards, edited text and so on. In each copy it runs every locator and checks what came back.

There are two ways to fail, and they are not equally bad:

- **Found nothing.** The test stops and tells you. Annoying, but honest.
- **Found the wrong element.** The test clicks something else and may still pass.

Here is a common selector for the second "Add to cart" button in a shop listing:

```
$ node dist/cli.js examples/shop-listing.html -s 'li:nth-child(2) button' --no-generate

    SURVIVED  WRONG  AMBIGUOUS  NOTHING  LOCATOR
146/180  81%     34          0        0  li:nth-child(2) button  (yours)
```

It never fails loudly. In 34 of 180 changed pages it adds a different product to the cart.

## Quick start

**In the browser:** open the [page](https://ragnar-lothbrok.github.io/selector-shakedown/), load a sample or paste HTML, and click an element. Open any locator to see what broke it, and "See page" to look at the changed page. Your HTML stays in the tab.

**On the command line** (Node 22.13 or later):

```bash
git clone https://github.com/ragnar-lothbrok/selector-shakedown.git
cd selector-shakedown
npm install
node dist/cli.js examples/product-page.html --target '#add-to-cart' --snippets
```

`npm install` also builds the project. The package is not on npm.

```
    SURVIVED  WRONG  AMBIGUOUS  NOTHING  LOCATOR
172/180  96%      0          0        8  getByRole('button', { name: 'Add to cart' })
172/180  96%      0          0        8  getByText('Add to cart')
172/180  96%      0          0        8  #add-to-cart
...
154/180  86%      0          0       26  .css-7x3n5q
152/180  84%      0          0       28  getByTestId('add-to-cart')
...
122/180  68%     32          0       26  /html/body/main/div/section/div/button[1]

Primary   getByRole('button', { name: 'Add to cart' })
Fallback  #add-to-cart
Together  180/180 survived, 0 wrong element
```

Test your own locators, and fail a build when one of them is risky:

```bash
node dist/cli.js page.html \
  --selector "getByRole('button', { name: 'Save' })" \
  --selector ".toolbar > button:nth-child(2)" \
  --min-survival 80 --fail-on-wrong
```

`--json` prints the full result. `--help` lists every option.

Exit codes: `0` done, `1` a check you asked for failed, `2` bad input, such as a missing file or a target that matches several elements.

**From code:** install it from GitHub, along with jsdom to parse the page.

```bash
npm install github:ragnar-lothbrok/selector-shakedown jsdom
```

Save this as `example.mjs` and run `node example.mjs`:

```js
import { JSDOM } from 'jsdom';
import { shakedown, exportSnippets } from 'selector-shakedown';

const html = `
  <main>
    <h1>Profile</h1>
    <button class="cancel">Cancel</button>
    <button class="save" id="save">Save changes</button>
  </main>`;

const doc = new JSDOM(html).window.document;
const target = doc.querySelector('#save');
const report = shakedown(doc, target, { seed: 'my-seed', locators: ['button:nth-of-type(2)'] });

for (const r of report.tested) {
  console.log(`${r.survived}/${r.trials} survived, ${r.wrong} wrong: ${r.text}`);
}
if (report.recommendation) console.log(exportSnippets(report.recommendation).playwright);
```

The engine works on any standard `Document`, so it runs in Node with jsdom and in the browser.

## Locators it understands

- CSS and XPath
- Playwright `getByRole` (with `name`, `exact`, `level`), `getByLabel`, `getByText`, `getByTestId`
- Chains with `locator`, `filter({ hasText })`, `first`, `last` and `nth`

It suggests locators of all these kinds for the element you pick. Names can be strings or regular expressions. Anything else is reported as unsupported, not ignored.

## What it changes

| Id | Change |
| --- | --- |
| `rehash-classes` | Classes that look build-generated (`css-1k2j3h`, `Button_root__x7Yz9`) get new hashes |
| `regenerate-ids` | Ids that look generated (`:r3:`, `ember412`) get new values; labels stay connected |
| `rename-names` | One hand-written class or id, on the target or around it, is renamed |
| `wrap` | One or two wrapper elements appear around the target or its ancestors |
| `reorder-siblings` | The target, or the card or row that holds it, swaps places with its siblings |
| `insert-sibling` | A similar sibling or a notice is added next to the target or an ancestor |
| `edit-text` | One piece of text changes: half the time the target's own, otherwise text near it |
| `remove-attribute` | One `data-*`, `aria-label`, `title`, `name`, `placeholder`, `alt` or `role` attribute goes |
| `combined` | Three of the above at once |

Each runs 20 times by default with different random choices. The choices come from a seed, so the same page, target and seed always give the same result.

## How scoring works

1. Each locator runs on the original page. Only those that find the target, and nothing else, are tested.
2. Each changed copy gives one of four outcomes:

   | Outcome | Meaning |
   | --- | --- |
   | Survived | One match, and it is the target |
   | Nothing | No match |
   | Ambiguous | Several matches. Playwright stops with an error; `querySelector` takes the first |
   | Wrong | One match, and it is another element |

3. The score is `(survived − wrong) / trials`, so one wrong match cancels one survival. Ties go to what a user can see (role, label), then test ids, text, CSS and XPath.
4. A locator that finds a wrong element in more than 5% of trials is never recommended.
5. Up to two fallbacks are added, and only if they rescue trials the earlier locators lost. "Together" is the result of trying them in order and taking the first that matches exactly one element.

The target is tracked by holding a reference to the element itself. Nothing is added to the page, so no locator can find it by a marker.

A change type is left out of the count when the page has nothing for it to change, such as a page without generated ids.

## Known limits

- **The rates describe these made-up changes, not your site.** A 96% here is not a 96% chance of surviving your next release. The mix of changes and their weights are my own choices. Use the numbers to compare locators and to see how each one breaks.
- **Stylesheets are ignored when matching.** An element hidden by a CSS rule still counts as visible, and text from `::before` is not seen. The `hidden` attribute, `aria-hidden`, inline `display: none` and closed `<details>` are respected.
- **Role and name matching is a reimplementation.** Names and most roles come from [dom-accessibility-api](https://github.com/eps1lon/dom-accessibility-api), with extra rules to follow Playwright. In a comparison against Playwright 1.66 on Chrome 159, all 15,258 lookups on changed copies of four small pages agreed. Real pages will contain things those four do not. You can repeat it with [`scripts/compare-with-playwright.mjs`](scripts/compare-with-playwright.mjs).
- **No shadow DOM or iframes.** Only the HTML you give it is tested, before any script runs. For a page built by scripts, copy the rendered HTML from the browser's developer tools.
- **Generated names are guessed from their shape.** An unusual hash may be treated as hand-written, or the reverse.
- **A match inside the target counts as wrong.** If a locator finds the `<span>` in your button, a click may still work, but it is not the element you picked.
- **The web page removes scripts, frames and event handlers** from pasted HTML, so `:nth-child` positions can differ from the live page. It shows what it removed. The command line keeps them in place but does not run them.
- **Snippets are starting points.** The Cypress ones use [Testing Library](https://testing-library.com/docs/cypress-testing-library/intro/) for roles, labels and text, and its matching rules differ a little from Playwright's.

## Related

[Selector Forge](https://github.com/Intuned/selector-forge) is a browser extension that generates selectors. If you already have a tool like that, paste its output here to see how it holds up.

## Development

```bash
npm test            # unit tests
npm run typecheck   # types in the engine, web page and tests
npm run dev         # web page with live reload
npm run build       # engine and command line tool, into dist/
npm run build:web   # web page, into site/
```

## Licence

[MIT](LICENSE)
