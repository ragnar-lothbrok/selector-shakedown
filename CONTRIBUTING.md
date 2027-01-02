# Contributing to Selector Shakedown

Thank you for wanting to help. This is a small open source project under the [MIT licence](LICENSE). Anything you contribute is released under the same licence.

## What you need

- Node 22.13 or later, with npm
- Git
- Google Chrome, only for the optional comparison against Playwright

## Setup

```bash
git clone https://github.com/ragnar-lothbrok/selector-shakedown.git
cd selector-shakedown
npm install
```

`npm install` also builds the command line tool into `dist/`.

## Checks

Run these before you open a pull request. CI runs the same ones, on Node 22 and 24, and the Chrome ones on Node 24.

```bash
npm run typecheck   # strict TypeScript over src/, web/ and test/
npm test            # all unit tests
npm run test:browser  # the built web page in Chrome; needs Google Chrome
npm run test:cypress  # every Cypress snippet in a real Cypress project; downloads Cypress the first time
npm run build:web   # the web page and documentation build
```

To run one test file, or the tests whose name matches some text:

```bash
npx vitest run test/mutations.test.ts
npx vitest run -t "wrong"
```

What each test file covers:

| File | Covers |
| --- | --- |
| `test/mutations.test.ts` | Every kind of page change: what it alters, that the target stays in the page, that the same seed repeats |
| `test/locators.test.ts` | Reading locators and matching them: roles, names, labels, text, chains |
| `test/shakedown.test.ts` | Uniqueness, the four outcomes including the wrong-element case, repeatability, the recommendation and snippets |
| `test/nested.test.ts` | Shadow roots and iframes: opening, copying, matching, changing, suggestions and snippets |
| `test/cli.test.ts` | The command line tool: output, JSON, exit codes, and one run of the compiled command |
| `test/rules.test.ts` | Change rules: what each action does, every refusal, and rules inside a run |
| `test/config.test.ts` | `--rules` and `--config`: output, exit codes, and every mistake in a file that must be refused |
| `test/web.test.ts` | The parts of the web page that run without a browser: packing a test into a link and reading an opened file |
| `test/browser/page.browser.ts` | The built web page in real Chrome: loading a page, settings, links, layout on a phone, and that the snippets find the target |
| `test/docs.test.ts` | That `docs/` mentions every option, export, kind of change and report field, and that the data model diagram names every field |

If you change how locators are matched, also run the comparison against real Playwright. It loads changed pages in Chrome and must report 0 differences.

```bash
npm run compare
```

If the number of comparisons changes, update it in `README.md` and `docs/how-it-works.html`.

To look at the web page while you work:

```bash
npm run dev
```

The link to the documentation only works in the built site (`npm run build:web`, then serve the `site/` folder). The pages in `docs/` can also be opened straight from disk.

## Code layout

- `src/engine/` is the engine. It uses only standard DOM calls, so it runs in Node with jsdom and in a browser. Keep it free of Node-only and browser-only code.
- `src/command.ts` is the command line tool. `src/cli.ts` only starts it.
- `web/` is the web page. It imports the engine directly.
- `docs/` is hand-written HTML and CSS with no build step.
- `examples/` holds the sample pages used by the web page, the tests and the README.

## Conventions

- TypeScript in strict mode, ES modules, two-space indent, single quotes, semicolons. There is no linter or formatter, so match the code around you.
- Comments say why, not what.
- A page can hold shadow roots and iframes. Walk it with the helpers in `src/engine/tree.ts`; `querySelectorAll`, `contains` and `parentElement` stop at their edges.
- Read attributes with `getAttribute` and children through `childNodes`. Form fields named `id` or `children` shadow the DOM properties of their form.
- Anything random goes through the seeded generator in `src/engine/rng.ts`. Never call `Math.random` or read the clock in the engine: the same seed must give the same report.
- A page change must never remove or replace the target element, and must return `null` when the page has nothing for it to change.
- Text shown to people is plain and specific. Say what happened and what to do.
- No new runtime dependency without a good reason. There are two today.
- Commit messages: one short line in the imperative, such as "Add a change that removes wrapper elements". Add a body when the reason is not obvious.

## Proposing a change

1. For anything larger than a small fix, open an issue first and describe what you want to change and why.
2. Fork the repository and make a branch from `main`.
3. Make the change, with tests. A new kind of page change needs a test in `test/mutations.test.ts` and a row in `docs/how-it-works.html` and the README. A new option or report field needs its line in `docs/`; `test/docs.test.ts` will tell you if you forget.
4. Run the checks above.
5. Open a pull request that says what changed, why, and how you tested it.

A reviewer will look for these things:

- The tests pass, and new behaviour has a test that would fail without the change.
- Reports stay repeatable for a given seed. If your change alters the numbers for existing seeds, say so, and update the figures quoted in the README and `docs/`.
- Matching still agrees with Playwright, where matching was touched.
- The web page still loads nothing from other sites and runs nothing from pasted HTML.
- The README, `docs/` and the help text of the command still describe what the code does.
- Claims are modest. Survival rates describe synthetic changes, and the wording must keep saying so.

## Sample data

Use invented data only, in examples, tests, issues and pull requests.

- Never add real personal data: no real names, addresses, phone numbers or account details.
- Never add secrets, keys, tokens or `.env` files.
- Do not paste HTML copied from a real site, your employer's or anyone else's. Rebuild the structure you need with made-up names and text.
- If you report a bug, reduce the page to the smallest made-up HTML that shows it.

## Reporting a problem

Open an issue with the HTML (invented, as above), the target, the locator, the seed, and what you expected. The seed matters: with it, anyone can rebuild the exact changed page.
