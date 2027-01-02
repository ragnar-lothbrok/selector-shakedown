# Selector Shakedown

Selector Shakedown is a selector tester for flaky browser tests. It stress tests CSS, XPath and Playwright selectors, and shows which survive page changes, which break, and which quietly click the wrong element. It is for people who write or maintain tests with Playwright, Cypress or plain DOM queries. It runs in a browser tab, on the command line, or as a module in your own scripts. There is no server and no account.

**[Try it in your browser](https://ragnar-lothbrok.github.io/selector-shakedown/)** · [Documentation](https://ragnar-lothbrok.github.io/selector-shakedown/docs/) · [Contributing](CONTRIBUTING.md)

[![The web page: a shop page bolted to a test rig, with a gauge for each kind of change, and the test report next to it](docs/screenshots/tool-light.png)](https://ragnar-lothbrok.github.io/selector-shakedown/)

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

## Contents

[Features](#features) · [Requirements](#requirements) · [How to use it](#how-to-use-it) · [Configuration](#configuration) · [Locators it understands](#locators-it-understands) · [What it changes](#what-it-changes) · [Scoring](#how-scoring-works) · [Known limits](#known-limits) · [Architecture and design](#architecture-and-design) · [Development](#development)

## Features

- Suggests locators for the element you pick: CSS, XPath, and Playwright `getByRole`, `getByLabel`, `getByText` and `getByTestId`. You can add your own.
- Checks that each locator finds the target, and only the target, before testing it.
- Applies nine kinds of page change, 20 times each by default. The same seed always gives the same result.
- Counts four outcomes on their own: survived, found nothing, found several, found the wrong element.
- Shows the change behind every failure. In the browser you can open the changed page and see the target and the wrong match outlined.
- Recommends a primary locator and adds fallbacks only where they help.
- Looks into open shadow roots and iframes, as Playwright does.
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

## How to use it

There are three ways in. They share one engine, so they give the same numbers.

| You want to | Use |
| --- | --- |
| Try a selector, or find a better one | [The web page](#in-the-browser) |
| Check selectors in a build, or from a terminal | [The command line tool](#on-the-command-line) |
| Call it from your own script | [The module](#from-code) |

### In the browser

Nothing to install: open the [page](https://ragnar-lothbrok.github.io/selector-shakedown/).

1. **Load your page.** Paste HTML, open an HTML file, or drop one anywhere on the page. Or start with a sample. See [Getting the HTML of your page](#getting-the-html-of-your-page).
2. **Pick the target.** Click the element in the preview. You can also type a locator that finds it.
3. **Add your own locators** under "Your test", one per line, and press "Run again". Tick "Test only my own locators" to leave the suggestions out.
4. **Read the results.** The recommended locator is on top, with snippets to copy. Each gauge is one kind of change, and the fill is how often the locator survived it; red stripes mean it found the wrong element. Open any row to see what broke it on the gauges under the page, and press "See page" to look at the changed page.
5. **Make it fit your site.** Press a gauge under the page to switch off a change that never happens to you. Under "Your own change rules", [describe ones that do](https://ragnar-lothbrok.github.io/selector-shakedown/docs/how-it-works.html#rules).
6. **Share it.** "Copy link to this test" reopens the same page, target and settings for someone else. The page travels inside the link, after the `#`, which browsers do not send to a server. Anyone who gets the link can read the page in it.

Your HTML stays in the tab.

### On the command line

```bash
git clone https://github.com/ragnar-lothbrok/selector-shakedown.git
cd selector-shakedown
npm install
node dist/cli.js examples/product-page.html --target '#add-to-cart' --snippets
```

`npm install` also builds the project. The package is not on npm. The result:

```
    SURVIVED  WRONG  AMBIGUOUS  NOTHING  LOCATOR
172/180  96%      0          0        8  getByRole('button', { name: 'Add to cart' })
172/180  96%      0          0        8  getByText('Add to cart')
172/180  96%      0          0        8  #add-to-cart
...
122/180  68%     32          0       26  /html/body/main/div/section/div/button[1]

Primary   getByRole('button', { name: 'Add to cart' })
Fallback  #add-to-cart
Together  180/180 survived, 0 wrong element
```

Common jobs:

| Job | Command |
| --- | --- |
| Suggest locators for an element | `node dist/cli.js page.html --target '#save'` |
| Test one locator of your own | `node dist/cli.js page.html -s '.toolbar button' --no-generate` |
| Test a list from a file | `node dist/cli.js page.html -t '#save' -f locators.txt` |
| Fail when a locator is risky | add `--min-survival 80 --fail-on-wrong` |
| Check many targets at once | `node dist/cli.js --config examples/shakedown.config.json` |
| Test a change you are planning | add `--rules examples/rules.json` |
| Get everything as data | add `--json`, and `--trials` for every single trial |

Put quotes around locators. In a locator file, a line that starts with `# ` is a comment; `#save` is a locator. `--help` lists every option.

Exit codes: `0` done, `1` a check you asked for failed, `2` bad input, such as a missing file or a target that matches several elements.

### In a build

Write a [config file](https://ragnar-lothbrok.github.io/selector-shakedown/docs/cli.html#config) that lists your pages, targets and locators:

```json
{
  "minSurvival": 80,
  "failOnWrong": true,
  "targets": [
    {
      "name": "Save button",
      "page": "pages/profile.html",
      "target": "#save",
      "selectors": ["getByRole('button', { name: 'Save' })"]
    }
  ]
}
```

Then run it as a step. For GitHub Actions:

```yaml
- uses: actions/setup-node@v7
  with:
    node-version: 24
- run: npm install --no-save github:ragnar-lothbrok/selector-shakedown
- run: npx selector-shakedown --config shakedown.config.json
```

The step fails when any locator fails, and says which one and why:

```
Check failed: Second card on the listing: li:nth-child(2) button: survived 183 of 239, below 80% and found the wrong element in 30 of 239
```

A locator that could not be tested, because the chosen changes found nothing to change, fails too. It never passes quietly.

### From code

Install it from GitHub, along with jsdom to parse the page.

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

The engine works on any standard `Document`, so it runs in Node with jsdom and in the browser. If the page has shadow roots or iframes, pass it through `openPage(doc, parse)` first; `parse` is your function from HTML text to a `Document`.

### Getting the HTML of your page

Use the page as the browser shows it, not "View source", which misses whatever scripts added.

- **By hand:** open the browser's developer tools, right-click the `<html>` element and copy its outer HTML.
- **From a Playwright test:** `fs.writeFileSync('page.html', await page.content())`.
- **From a Cypress test:** `cy.document().then((doc) => cy.writeFile('page.html', doc.documentElement.outerHTML))`.
- **With web components or iframes:** those three leave out shadow roots and what is inside iframes. Paste [save-page.js](https://ragnar-lothbrok.github.io/selector-shakedown/docs/save-page.js) into the console and run `copy(savePage())`. In a Playwright test, run `await page.addScriptTag({ path: 'save-page.js' })` and then `await page.evaluate(() => savePage())`.

A saved page can hold names, addresses or tokens from the account you were signed in with. Use a test account, and look before you commit or share the file.

### Reading the results

| Column | Meaning | What to do |
| --- | --- | --- |
| Survived | Found the target, and only the target | Higher is better |
| Wrong | Found one element, but not yours | Avoid. The test may click the wrong thing and still pass |
| Ambiguous | Found several | Playwright stops with an error; `querySelector` takes the first |
| Nothing | Found no element | The test fails and says so |

### When something goes wrong

| Message | Why, and what to do |
| --- | --- |
| The target must match exactly one element | Your `--target` matches none or several. Make it narrower; it only has to work on the page as it is now |
| Not tested, because they do not find the target alone | That locator already finds nothing, or several elements, on the unchanged page |
| Skipped ...: nothing on this page to change | The page has, for example, no generated ids. Those changes are left out of the count |
| No locator is worth recommending | Every locator breaks or goes wrong too often. A test id or a clear label on the element would help |
| No element found, but it is on the page | A script may have added it, or it sits in a shadow root or an iframe that was not saved. Save the page with `save-page.js`, see above |
| No element found, and it is in an iframe | Start the locator with `frameLocator('iframe')`, as in Playwright |

## Configuration

There are no environment variables and nothing is read unless you name it. Everything is an option; a config file (`--config`) is a way to write the options down for several targets at once.

| Setting | Command line | Module option | Web page | Default |
| --- | --- | --- | --- | --- |
| Seed for the random choices | `--seed` | `seed` | Seed | `shakedown` |
| Trials per kind of change | `--runs` (1 to 1000) | `runs` | Runs per change (1 to 1000) | 20 |
| Attribute read by `getByTestId` | `--test-id` | `testIdAttribute` | Test id attribute | `data-testid` |
| Your own locators | `--selector`, `--selectors` | `locators` | Your own locators | none |
| Leave out the suggested locators | `--no-generate` | `generate: false` | Test only my own locators | suggestions on |
| Use only some kinds of change | `--mutation` | `mutations` | The gauges under the page | all nine |
| Change rules of your own | `--rules` | `extraMutations`, with `parseRules` | Your own change rules | none |
| Several targets in one run | `--config` | call `shakedown` once per target | not available | one target |

In a config file the same settings are spelt `seed`, `runs`, `testId`, `generate`, `mutations`, `minSurvival`, `failOnWrong` and `rules`.

The [documentation](https://ragnar-lothbrok.github.io/selector-shakedown/docs/) has a page for the [command line](https://ragnar-lothbrok.github.io/selector-shakedown/docs/cli.html) and one for the [module and the JSON report](https://ragnar-lothbrok.github.io/selector-shakedown/docs/api.html).

## Locators it understands

- CSS and XPath
- Playwright `getByRole` (with `name`, `exact`, `level`), `getByLabel`, `getByText`, `getByTestId`
- Chains with `locator`, `filter({ hasText })`, `first`, `last` and `nth`
- `frameLocator('…')` and `contentFrame()` to go into an iframe

As in Playwright, everything but XPath looks into open shadow roots, and nothing looks into an iframe unless you say so. When several iframes match, the result is "found several", because Playwright stops there.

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
- **Role and name matching is a reimplementation.** Names and most roles come from [dom-accessibility-api](https://github.com/eps1lon/dom-accessibility-api), with extra rules to follow Playwright. In a comparison against Playwright 1.66 on Chrome 159, all 26,034 lookups on changed copies of six small pages agreed. Two of the pages are built from shadow roots and iframes. Real pages will contain things those six do not. CI repeats it on every push, and you can run it with `npm run compare`.
- **Only the HTML you give it is tested.** No script runs and nothing is loaded. For a page built by scripts, save the rendered page, see [Getting the HTML of your page](#getting-the-html-of-your-page).
- **Shadow roots and iframes have to be in the HTML**, as `<template shadowrootmode="open">` and `srcdoc`. Closed shadow roots and iframes of another site cannot be read by any script, so they cannot be tested. Inside `:is()`, `:not()` and `:has()` a CSS selector does not cross into a shadow root.
- **Generated names are guessed from their shape.** An unusual hash may be treated as hand-written, or the reverse.
- **A match inside the target counts as wrong.** If a locator finds the `<span>` in your button, a click may still work, but it is not the element you picked.
- **The web page removes scripts, frames and event handlers** from pasted HTML, so `:nth-child` positions can differ from the live page. It shows what it removed. The command line keeps them in place but does not run them.
- **Snippets are starting points.** The Cypress ones use [Testing Library](https://testing-library.com/docs/cypress-testing-library/intro/) for roles, labels and text, and its matching rules differ a little from Playwright's. Testing Library does not look into shadow roots, so there the Cypress snippet uses CSS, if need be from the next best locator.

## What is real and what is a stand-in

- **Locator matching is a stand-in for Playwright.** No browser is driven. The matching is this project's own code, checked against real Playwright by `npm run compare`, on six small pages.
- **The page changes are invented.** They imitate common kinds of change. They are not recorded from real releases.
- **The sample pages are made up.** The shop, the lamp and the allotment club in `examples/` do not exist.
- **The snippets are generated text.** The browser tests run the Playwright and plain JavaScript ones in Chrome on the sample pages and check that they find the target. The Cypress ones run in a real Cypress project, in `test/cypress`, on the same pages.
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
| A check that had nothing to test | It fails. Passing would let a build go green without testing anything. | `failure` in `src/command.ts` |
| Your rules and "several at once" | Your rules join the mix of three changes. Without rules the mix is unchanged. | `combineMutations` in `src/engine/mutations.ts` |
| Most runs per change | 1000, the same on the web page and the command line. | `MAX_RUNS` in `src/engine/shakedown.ts` |
| Weight of a rule without `chance` | It runs as often as every other kind of change, although each run is the same, so all kinds weigh the same in the totals. | `shakedownSteps` in `src/engine/shakedown.ts` |
| Files the web page opens | Names ending in `.html`, `.htm`, `.xhtml` or `.txt`, or an HTML or plain text type, up to 2 MB, the same limit as pasting. | `web/files.ts` |

## Related

[Selector Forge](https://github.com/Intuned/selector-forge) is a browser extension that generates selectors. If you already have a tool like that, paste its output here to see how it holds up.

## Architecture and design

The diagrams are draw.io files that also display as pictures. To change one, open the `.drawio.svg` file from [`docs/diagrams/`](docs/diagrams) in [draw.io](https://app.diagrams.net) and save it under the same name.

### Architecture

There is no server and no database. The same engine runs in two places: inside a browser tab, and inside Node on your own machine. GitHub Pages only hands out the static files of the web page.

[![Architecture: the web page and the command line tool share one engine; GitHub only serves static files](docs/diagrams/architecture.drawio.svg)](docs/diagrams/architecture.drawio.svg)

- **Web page** (`web/`): the screen. Loads a page you paste, open or drop, lets you click the target, shows the results and the changed pages, and makes a link to a test when you ask for one.
- **Preview frames** (`web/frame.ts`): two sandboxed frames that show a cleaned copy of your HTML. Scripts cannot run in them and they load nothing from the network.
- **Engine** (`src/engine/`): everything that matters. Reads locators, matches them, changes copies of the page, counts outcomes, picks a recommendation and writes snippets. It needs a standard `Document` and nothing else.
- **Command line tool** (`src/command.ts`, entry `src/cli.ts`): reads your files, parses the HTML with jsdom, calls the engine and prints a table or JSON. It writes no files.
- **jsdom** (a dependency): gives Node a `Document`. It runs no scripts and loads no resources from the page.
- **Your own script**: any code that imports the engine as a module.
- **Documentation** (`docs/`): hand-written HTML and CSS, copied next to the built web page.
- **GitHub Actions** (`.github/workflows/ci.yml`): runs the type check and the unit tests on Node 22 and 24, the browser tests and the comparison with Playwright on Node 24, then builds `site/` and publishes it.
- **GitHub Pages** (outside the project): serves the static files. The web page sends nothing back to it: its content policy lets it load its own files and allows no other connection.
- **Playwright comparison** (`scripts/compare-with-playwright.mjs`): a development check that runs the same lookups in real Chrome. It is not part of the tool.

### Main flows

**Click an element in the browser, get a result**

[![Sequence: from choosing a page to seeing results in the browser](docs/diagrams/flow-browser.drawio.svg)](docs/diagrams/flow-browser.drawio.svg)

**Check a whole suite in a build**

[![Sequence: one config file checks every target in a build](docs/diagrams/flow-build.drawio.svg)](docs/diagrams/flow-build.drawio.svg)

Nothing is printed until every target has run, so bad input never leaves half a report.

### Data model

There is no database. These are the structures the engine works with; the report is what `shakedown` returns and what `--json` prints.

[![Data model: a report holds locator reports, trials and a recommendation](docs/diagrams/data-model.drawio.svg)](docs/diagrams/data-model.drawio.svg)

- A `Step` has one of nine kinds: `css`, `xpath`, `role`, `label`, `text`, `testid`, `filter`, `nth`, `frame`. Each step searches inside the results of the one before. `frame` goes into the iframe that was found.
- A `Hit` outcome is `survived`, `missing`, `wrong` or `ambiguous`. A baseline can also be `invalid`, with an `error`, when the locator cannot be read.
- A `Mutation` is one kind of change. Nine are built in; `parseRules` turns your JSON rules into more of them.
- `SharedTest` is what a link to a test carries. It belongs to the web page (`web/share.ts`), not to the engine.

**Where state is kept**

| Place | What is there | For how long |
| --- | --- | --- |
| Memory | The page, the target, the report | Until the tab is closed or the command ends |
| The link, after `#` | A `SharedTest`, compressed, only when you press "Copy link to this test" | As long as you keep the link. It is taken out of the address bar when opened |
| Your files | Pages, locators, rules and config, read by the command line tool | Yours. The tool never writes to them |
| Browser storage, cookies | Nothing | |

**Formats read and written**

| Format | Read or written | Where it is described |
| --- | --- | --- |
| HTML page | Read: a file, standard input, a paste, an opened or dropped file (web page limit 2 MB) | |
| Locator file | Read: plain text, one locator per line, `# ` starts a comment | `--selectors` in the command line docs |
| Rules file | Read: JSON, a list of rules or `{ "rules": [...] }` | `examples/rules.json`, "Your own change rules" in the docs |
| Config file | Read: JSON with `targets` and shared settings | `examples/shakedown.config.json`, "Several targets from a config file" in the docs |
| Report | Written to standard output: a text table, or JSON with `--json` | "Report format" in the docs |
| Snippets | Written to standard output or shown on the page: Playwright, Cypress, plain JavaScript | |
| Link to a test | Written to the clipboard: the page address, `#s=`, then compressed JSON in URL-safe base64 | `web/share.ts` |

### Design decisions

- **One engine on a standard `Document`.** The web page, the command line tool and your scripts share the same code, so they give the same numbers.
- **The target is tracked without marking it.** In each copy the target is found by its position before anything changes, then held as an object. Nothing is added to the page that a locator could match.
- **Every trial has its own seed.** It is the run seed, the kind of change and the run number joined together, so any single trial can be rebuilt exactly, which is what "See page" does.
- **"Wrong element" is counted apart from "nothing".** The score is survived minus wrong, over trials, and a locator that lands on a wrong element in more than 5% of trials is never recommended.
- **Fallbacks only where they help.** At most two are added, and only when they rescue trials the primary loses.
- **Matching is the tool's own code, not a browser.** That keeps it fast and lets it run anywhere. A script compares it with real Playwright in Chrome to keep it honest.
- **Pasted HTML is treated as untrusted.** It is cleaned, shown only in sandboxed frames without scripts, and the page's content policy allows no connection beyond loading its own files.
- **Nothing is stored.** No storage, no cookies, no server. A link is made only on request and holds the page in the part browsers do not send.
- **Rules and config are data, not code.** Both are JSON, unknown fields are refused, and rules are limited to seven fixed actions that cannot run anything.
- **Documentation is plain HTML with a test.** There is no build step for `docs/`, and a test fails when the code gains an option, export or field the pages do not mention.

## Development

```bash
npm install         # also builds the command line tool
npm test            # all unit tests, no browser needed
npm run test:browser  # the built web page in real Chrome
npm run compare     # locator matching against real Playwright, in Chrome
npm run test:cypress  # every Cypress snippet in a real Cypress project
npm run typecheck   # types in the engine, web page and tests
npm run dev         # web page with live reload
npm run build       # engine and command line tool, into dist/
npm run build:web   # web page and documentation, into site/
```

There is no linter. CI runs the type check and the unit tests on Node 22 and 24, and the three Chrome checks on Node 24. Those three need Google Chrome installed. The Cypress check has its own `package.json` in `test/cypress`, and downloads Cypress the first time; the others download nothing.

### Project layout

| Path | What is there |
| --- | --- |
| `src/engine/` | The engine: locator parsing and matching, the page changes, scoring, the recommendation and the snippets |
| `src/command.ts`, `src/cli.ts` | The command line tool and its thin entry file |
| `web/` | The web page, built with Vite |
| `docs/` | The documentation pages: plain HTML and CSS, no build step. The draw.io diagrams are in `docs/diagrams/` |
| `examples/` | Four made-up sample pages, one of them with shadow DOM and an iframe, a sample rules file and a sample config file |
| `test/` | Unit tests, including one that keeps `docs/` in step with the code. `test/browser/` holds the tests that need Chrome, and `test/cypress/` a small Cypress project |
| `scripts/` | The comparison against Playwright |

The web page and the documentation are published together by the workflow in `.github/workflows/ci.yml` after the tests pass. The documentation ends up under `docs/` on the same site.

## Contributing

Changes are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers setup, tests, conventions and how to propose a change.

## Licence

[MIT](LICENSE)
