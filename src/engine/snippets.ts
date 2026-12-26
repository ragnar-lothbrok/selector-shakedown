import { cssString } from './dom.js';
import { formatMatch, formatStep, quote, type Locator, type Step, type TextMatch } from './locator.js';
import type { Recommendation } from './recommend.js';

export interface Snippets {
  playwright: string;
  cypress: string;
  javascript: string;
}

export interface SnippetOptions {
  testIdAttribute?: string;
}

/** Snippets for a recommendation. Fallbacks run only when the earlier locator does not match exactly one element. */
export function exportSnippets(recommendation: Recommendation, options: SnippetOptions = {}): Snippets {
  const attr = options.testIdAttribute ?? 'data-testid';
  const locators = [recommendation.primary, ...recommendation.fallbacks].map((r) => r.locator);
  return { playwright: playwright(locators, attr), cypress: cypress(locators, attr), javascript: javascript(locators, attr) };
}

const playwrightCall = (locator: Locator) => `page.${locator.steps.map(formatStep).join('.')}`;

function playwright(locators: Locator[], attr: string): string {
  const [primary, ...fallbacks] = locators.map(playwrightCall);
  const usesTestId = locators.some((l) => l.steps.some((s) => s.kind === 'testid'));
  const setup = usesTestId && attr !== 'data-testid' ? `// playwright.config: use: { testIdAttribute: ${quote(attr)} }\n` : '';
  if (fallbacks.length === 0) return `${setup}const target = ${primary};\n`;
  return `${setup}// Uses the first locator that matches exactly one element.
// count() does not wait, so make sure the page has loaded first.
async function firstUnique(...locators) {
  for (const locator of locators) {
    if ((await locator.count()) === 1) return locator;
  }
  throw new Error('No locator matched exactly one element');
}

const target = await firstUnique(
${[primary, ...fallbacks].map((call) => `  ${call},`).join('\n')}
);
`;
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/\s+/g, '\\s+');
}

/** Testing Library matches whole strings, so a loose match becomes a regular expression. */
function testingLibraryMatch(match: TextMatch, exact: boolean | undefined): string {
  return typeof match === 'string' && !exact ? `/${escapeRegex(match)}/i` : formatMatch(match);
}

function testIdCss(id: TextMatch, attr: string): string | null {
  return typeof id === 'string' ? `[${attr}=${cssString(id)}]` : null;
}

function cypressCall(locator: Locator, attr: string): { code: string; library: boolean } | null {
  let library = false;
  const calls: string[] = [];
  for (const [i, step] of locator.steps.entries()) {
    const query = i === 0 ? 'get' : 'find';
    const findBy = i === locator.steps.length - 1 ? 'findBy' : 'findAllBy';
    switch (step.kind) {
      case 'css':
        calls.push(`${query}(${quote(step.value)})`);
        break;
      case 'testid': {
        const css = testIdCss(step.id, attr);
        if (!css) return null;
        calls.push(`${query}(${quote(css)})`);
        break;
      }
      case 'role': {
        library = true;
        const options = [
          step.name === undefined ? '' : `name: ${testingLibraryMatch(step.name, step.exact)}`,
          step.level === undefined ? '' : `level: ${step.level}`,
        ].filter(Boolean);
        calls.push(`${findBy}Role(${quote(step.role)}${options.length ? `, { ${options.join(', ')} }` : ''})`);
        break;
      }
      case 'label':
        library = true;
        calls.push(`${findBy}LabelText(${testingLibraryMatch(step.text, step.exact)})`);
        break;
      case 'text':
        library = true;
        calls.push(`${findBy}Text(${testingLibraryMatch(step.text, step.exact)})`);
        break;
      case 'filter': {
        const pattern = typeof step.hasText === 'string' ? `/${escapeRegex(step.hasText)}/i` : formatMatch(step.hasText);
        calls.push(`filter((_, el) => ${pattern}.test(el.textContent))`);
        break;
      }
      case 'nth':
        calls.push(`eq(${step.index})`);
        break;
      case 'xpath':
        return null;
    }
  }
  return { code: `cy.${calls.join('.')}`, library };
}

function cypress(locators: Locator[], attr: string): string {
  const calls = locators.map((locator) => cypressCall(locator, attr)).filter((call) => call !== null);
  const [primary, ...others] = calls;
  if (!primary) return '// The recommended locators are XPath only, which Cypress does not support without a plugin.\n';
  const lines: string[] = [];
  if (calls.length < locators.length) lines.push('// XPath locators are left out: Cypress needs a plugin for them.');
  if (calls.some((call) => call.library)) lines.push('// findBy… commands come from @testing-library/cypress', '');
  lines.push(`${primary.code}.should('have.length', 1);`);
  if (others.length) lines.push('', '// Alternatives if that one stops working:', ...others.map((call) => `// ${call.code}`));
  return `${lines.join('\n')}\n`;
}

function plainQuery(locator: Locator, attr: string): string | null {
  const parts: string[] = [];
  for (const step of locator.steps as Step[]) {
    if (step.kind === 'css' && !(step.value.includes(',') && locator.steps.length > 1)) parts.push(step.value);
    else if (step.kind === 'testid' && testIdCss(step.id, attr)) parts.push(testIdCss(step.id, attr) as string);
    else if (step.kind === 'xpath' && locator.steps.length === 1) return `byXPath(${quote(step.value)})`;
    else return null;
  }
  return `[...document.querySelectorAll(${quote(parts.join(' '))})]`;
}

function javascript(locators: Locator[], attr: string): string {
  const queries = locators.map((locator) => plainQuery(locator, attr)).filter((query) => query !== null);
  if (queries.length === 0) return '// None of the recommended locators can be written as plain CSS or XPath.\n';
  const lines: string[] = [];
  if (queries.length < locators.length) {
    lines.push('// Role, label and text locators have no plain DOM equivalent, so they are left out here.', '');
  }
  if (queries.some((query) => query.startsWith('byXPath'))) {
    lines.push(
      'function byXPath(path) {',
      '  const result = document.evaluate(path, document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);',
      '  return Array.from({ length: result.snapshotLength }, (_, i) => result.snapshotItem(i));',
      '}',
      '',
    );
  }
  lines.push(
    '// Accept a query only when it matches exactly one element.',
    'const target = [',
    ...queries.map((query) => `  () => ${query},`),
    '].map((query) => query()).find((found) => found.length === 1)?.[0] ?? null;',
  );
  return `${lines.join('\n')}\n`;
}
