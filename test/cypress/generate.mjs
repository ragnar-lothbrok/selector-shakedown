/*
 * Writes one Cypress test for every locator that can be exported to Cypress,
 * for a set of targets on the sample pages. Each test runs the snippet exactly
 * as a user would paste it and checks that it found the marked target.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { Resolver, exportSnippets, openPage, pageHtml, parseLocator, shakedown } from '../../dist/engine/index.js';

const TARGETS = {
  'shop-listing': ['li:nth-child(2) button', 'input', 'li:nth-child(3) h3'],
  'product-page': ['#add-to-cart', 'select', 'h1'],
  'signup-form': ['input[name=email]', 'button', 'input[value=weekly]'],
  'help-desk': ["locator('ticket-card').nth(1).getByTestId('reply')", '#ticket-field-90817 h2', "frameLocator('iframe').getByRole('button').first()", "frameLocator('iframe').getByLabel('Card number')"],
};
const EXTRA = ["frameLocator('iframe').locator('form button[type=submit]')", '#ticket-field-90817 h2', 'li:nth-child(2) button'];

const here = (path) => new URL(path, import.meta.url);
const parse = (html) => new JSDOM(html).window.document;
for (const folder of ['pages', 'e2e']) {
  rmSync(here(folder), { recursive: true, force: true });
  mkdirSync(here(folder));
}
let count = 0;
for (const [name, targets] of Object.entries(TARGETS)) {
  const tests = [];
  targets.forEach((text, i) => {
    const doc = openPage(parse(readFileSync(here(`../../examples/${name}.html`), 'utf8')), parse);
    const [target] = new Resolver(doc).find(parseLocator(text));
    const report = shakedown(doc, target, { runs: 2, locators: EXTRA });
    target.setAttribute('data-wanted', '');
    writeFileSync(here(`pages/${name}-${i}.html`), pageHtml(doc));
    for (const locator of report.tested) {
      const { cypress } = exportSnippets({ primary: locator, fallbacks: [] }, { shadow: report.targetInShadow });
      if (!cypress.includes('cy.')) continue;
      count++;
      const checked = cypress.replace(/;\n$/, ".and('have.attr', 'data-wanted');\n");
      tests.push(`  it(${JSON.stringify(`${text}: ${locator.text}`)}, () => {\n    cy.visit('/${name}-${i}.html');\n    ${checked.replace(/\n(?=.)/g, '\n    ')}  });\n`);
    }
  });
  writeFileSync(here(`e2e/${name}.cy.js`), `import '@testing-library/cypress/add-commands';\n\ndescribe('${name}', () => {\n${tests.join('')}});\n`);
}
console.log(`${count} snippets written`);
