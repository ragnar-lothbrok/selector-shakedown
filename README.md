# Selector Shakedown

Find out which selectors survive page changes, and which ones quietly pick the wrong element.

Selector Shakedown is a stress test for the selectors in browser tests. It is for people who write or maintain tests with Playwright, Cypress or plain DOM queries. It runs in a browser tab, on the command line, or as a module in your own scripts. There is no server and no account.

**[Try it in your browser](https://ragnar-lothbrok.github.io/selector-shakedown/)** · [Documentation](https://ragnar-lothbrok.github.io/selector-shakedown/docs/) · [Contributing](CONTRIBUTING.md)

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

## Features

- Suggests locators for the element you pick: CSS, XPath, and Playwright `getByRole`, `getByLabel`, `getByText` and `getByTestId`. You can add your own.
- Checks that each locator finds the target, and only the target, before testing it.
- Applies nine kinds of page change, 20 times each by default. The same seed always gives the same result.
- Counts four outcomes on their own: survived, found nothing, found several, found the wrong element.
- Shows the change behind every failure. In the browser you can open the changed page and see the target and the wrong match outlined.
- Recommends a primary locator and adds fallbacks only where they help.
- Exports Playwright, Cypress and plain JavaScript snippets.
- Can fail a build when one of your locators is risky (`--min-survival`, `--fail-on-wrong`).
- Checks many targets on many pages in one run, from a config file, with one summary and one exit code.
- Tests changes you describe yourself, such as "`data-testid` becomes `data-qa`", next to the built-in ones.
- In the browser, takes a page by paste, by opening a file or by dropping a file on the page.
- Makes a link that carries a whole test (page, target, settings) to someone else.
- Prints a table or JSON.

## Requirements

- Node 22.13 or later and npm, for the command line tool, the module and development.
- A current browser for the web page. Nothing needs to be installed for that.
- Google Chrome, only if you want to run the optional comparison against Playwright.

## Quick start

**In the browser:** open the [page](https://ragnar-lothbrok.github.io/selector-shakedown/), load a sample, paste HTML, open an HTML file or drop one on the page, and click an element. Open any locator to see what broke it, and "See page" to look at the changed page. Your HTML stays in the tab.

"Copy link to this test" puts a link on the clipboard that reopens the same page, target, seed, locators and rules. The page travels inside the link, after the `#`, which browsers do not send to a server. Anyone who gets the link can read the page in it, so do not make one from a page you would not send to that person.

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

Check a whole suite in one run. The config file lists pages, targets and your locators for each:

```bash
node dist/cli.js --config examples/shakedown.config.json
```

```
=== Add to cart on the product page
...
192/213  90%      0          0       21  getByRole('button', { name: 'Add to cart' })  (yours)
165/213  77%      0          0       48  getByTestId('add-to-cart')  (yours)
...
3 targets, 4 of your locators, 1 failed a check
Check failed: Second card on the listing: li:nth-child(2) button
```

Test a change your own site is about to make. `examples/rules.json` describes, among others, a team renaming `data-testid` to `data-qa`:

```bash
node dist/cli.js examples/product-page.html -s "getByTestId('add-to-cart')" -s '#add-to-cart' --no-generate --rules examples/rules.json --mutation test-id-renamed
```

```
  SURVIVED  WRONG  AMBIGUOUS  NOTHING  LOCATOR
20/20 100%      0          0        0  #add-to-cart  (yours)
 0/20   0%      0          0       20  getByTestId('add-to-cart')  (yours)
```

The formats of both files are in the documentation: [config file](https://ragnar-lothbrok.github.io/selector-shakedown/docs/cli.html#config) and [change rules](https://ragnar-lothbrok.github.io/selector-shakedown/docs/how-it-works.html#rules).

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

## Configuration

There are no environment variables and nothing is read unless you name it. Everything is an option; a config file (`--config`) is a way to write the options down for several targets at once.

| Setting | Command line | Module option | Web page | Default |
| --- | --- | --- | --- | --- |
| Seed for the random choices | `--seed` | `seed` | Seed | `shakedown` |
| Trials per kind of change | `--runs` (1 to 1000) | `runs` | Runs per change (1 to 200) | 20 |
| Attribute read by `getByTestId` | `--test-id` | `testIdAttribute` | Test id attribute | `data-testid` |
| Your own locators | `--selector`, `--selectors` | `locators` | Your own locators | none |
| Leave out the suggested locators | `--no-generate` | `generate: false` | not available | suggestions on |
| Use only some kinds of change | `--mutation` | `mutations` | not available | all nine |
| Change rules of your own | `--rules` | `extraMutations`, with `parseRules` | Your own change rules | none |
| Several targets in one run | `--config` | call `shakedown` once per target | not available | one target |

In a config file the same settings are spelt `seed`, `runs`, `testId`, `generate`, `mutations`, `minSurvival`, `failOnWrong` and `rules`.

The [documentation](https://ragnar-lothbrok.github.io/selector-shakedown/docs/) has a page for the [command line](https://ragnar-lothbrok.github.io/selector-shakedown/docs/cli.html) and one for the [module and the JSON report](https://ragnar-lothbrok.github.io/selector-shakedown/docs/api.html).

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

## What is real and what is a stand-in

- **Locator matching is a stand-in for Playwright.** No browser is driven. The matching is this project's own code, checked against real Playwright by the comparison script below, on four small pages.
- **The page changes are invented.** They imitate common kinds of change. They are not recorded from real releases.
- **The sample pages are made up.** The shop, the lamp and the allotment club in `examples/` do not exist.
- **The snippets are generated text.** They have not been run inside a real Playwright or Cypress project.
- **CSS and XPath are real.** They run through the DOM's own `querySelectorAll` and `document.evaluate`.

## Decisions made for the owner to confirm

These were product choices made while building the features above. Each took the cautious side and is easy to change.

| Decision | What was chosen | Where to change it |
| --- | --- | --- |
| May pasted HTML sit in a link? | Yes, but only in a link the user asks for with a button. The address bar is never updated while working, the page sits after the `#` so it is not sent to the server, and when a link is opened it is taken out of the address bar and the history entry straight away. Nothing is stored in the browser. | `web/main.ts`, "Link to this test" |
| How long may a link be? | 60,000 characters. A longer one is refused with a message, because chat and mail tools cut long links off. | `MAX_LINK` in `web/share.ts` |
| Format of the config file | JSON, with unknown field names refused. No new dependency was needed. | `readConfig` in `src/command.ts` |
| Suggested locators in a config run | Off unless the file says `"generate": true`, because the run is about your own locators. A single run still has them on. | `readConfig` in `src/command.ts` |
| Options next to `--config` | Only `--json`, `--trials` and `--snippets`. Everything else must be in the file, so the file alone says what was checked. | `NOT_WITH_CONFIG` in `src/command.ts` |
| Format of change rules | JSON with seven fixed actions. Rules cannot run code, cannot set event handlers or `style`, cannot touch `<head>` and cannot remove the target. At most 50 rules of 20 steps. | `src/engine/rules.ts` |
| Weight of a rule without `chance` | It runs as often as every other kind of change, although each run is the same, so all kinds weigh the same in the totals. | `shakedownSteps` in `src/engine/shakedown.ts` |
| Files the web page opens | Names ending in `.html`, `.htm`, `.xhtml` or `.txt`, or an HTML or plain text type, up to 2 MB, the same limit as pasting. | `web/files.ts` |

## Related

[Selector Forge](https://github.com/Intuned/selector-forge) is a browser extension that generates selectors. If you already have a tool like that, paste its output here to see how it holds up.

## Development

```bash
npm install         # also builds the command line tool
npm test            # all unit tests
npm run typecheck   # types in the engine, web page and tests
npm run dev         # web page with live reload
npm run build       # engine and command line tool, into dist/
npm run build:web   # web page and documentation, into site/
```

There is no linter. The type check is strict and CI runs it with the tests on Node 22 and 24.

To compare the matching with real Playwright, which needs Google Chrome:

```bash
npm run build
npm install --no-save playwright-core
node scripts/compare-with-playwright.mjs
```

### Project layout

| Path | What is there |
| --- | --- |
| `src/engine/` | The engine: locator parsing and matching, the page changes, scoring, the recommendation and the snippets |
| `src/command.ts`, `src/cli.ts` | The command line tool and its thin entry file |
| `web/` | The web page, built with Vite |
| `docs/` | The documentation pages: plain HTML and CSS, no build step |
| `examples/` | Three made-up sample pages, a sample rules file and a sample config file |
| `test/` | Unit tests, including one that keeps `docs/` in step with the code |
| `scripts/` | The comparison against Playwright |

The web page and the documentation are published together by the workflow in `.github/workflows/ci.yml` after the tests pass. The documentation ends up under `docs/` on the same site.

## Contributing

Changes are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, tests, conventions and how to propose a change.

## Licence

[MIT](LICENSE)
