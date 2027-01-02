import { splitSelector } from './css.js';
import { cssString } from './dom.js';
import { formatMatch, formatSteps, quote, type Locator, type Step, type TextMatch } from './locator.js';
import type { Recommendation } from './recommend.js';
import type { LocatorReport } from './shakedown.js';

export interface Snippets {
  playwright: string;
  cypress: string;
  javascript: string;
}

export interface SnippetOptions {
  testIdAttribute?: string;
  /** The target is in a shadow root: pass targetInShadow from the report. Playwright needs no change, the others do. */
  shadow?: boolean;
  /**
   * The tested locators, best first. When Cypress or plain JavaScript cannot express any recommended
   * locator, the best of these that it can express is used.
   */
  tested?: readonly LocatorReport[];
}

/** Snippets for a recommendation. Fallbacks run only when the earlier locator does not match exactly one element. */
export function exportSnippets(recommendation: Recommendation, options: SnippetOptions = {}): Snippets {
  const attr = options.testIdAttribute ?? 'data-testid';
  const locators = [recommendation.primary, ...recommendation.fallbacks].map((r) => r.locator);
  const shadow = options.shadow === true;
  const orNextBest = (write: (from: Locator[]) => string, can: (locator: Locator) => boolean): string => {
    if (locators.some(can)) return write(locators);
    const next = options.tested?.find((r) => r.survived > 0 && can(r.locator));
    if (!next) return write(locators);
    return `// The recommended locator cannot be written here. This is the next best one:\n// it survived ${next.survived} of ${next.trials}${next.wrong ? ` and found the wrong element in ${next.wrong}` : ''}.\n${write([next.locator])}`;
  };
  return {
    playwright: playwright(locators, attr),
    cypress: orNextBest((from) => cypress(from, attr, shadow), (locator) => cypressCall(locator, attr, shadow) !== null),
    javascript: orNextBest((from) => javascript(from, attr, shadow), (locator) => plainQuery(locator, attr, shadow) !== null),
  };
}

const playwrightCall = (locator: Locator) => `page.${formatSteps(locator.steps)}`;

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

/** A pattern for the whole text of an element. */
function textPattern(match: TextMatch, exact: boolean | undefined): string {
  if (typeof match !== 'string') return formatMatch(match);
  return exact ? `/^\\s*${escapeRegex(match)}\\s*$/` : `/${escapeRegex(match)}/i`;
}

function testIdCss(id: TextMatch, attr: string): string | null {
  return typeof id === 'string' ? `[${attr}=${cssString(id)}]` : null;
}

/**
 * Outside Playwright one selector cannot cross into a shadow root, so "a b"
 * becomes two searches. Null when the parts hang together in another way.
 */
function shadowParts(css: string): string[] | null {
  const [parts, ...others] = splitSelector(css);
  return parts && !others.length && parts.every(({ link }) => link === '' || link === ' ') ? parts.map((part) => part.css) : null;
}

function cypressCall(locator: Locator, attr: string, shadow: boolean): { code: string; library: boolean } | null {
  let library = false;
  const calls: string[] = [];
  const search = (css: string) => {
    const parts = shadow ? shadowParts(css) : [css];
    for (const part of parts ?? []) calls.push(`${calls.length ? 'find' : 'get'}(${quote(part)}${shadow ? ', { includeShadowDom: true }' : ''})`);
    return parts !== null;
  };
  for (const [i, step] of locator.steps.entries()) {
    // Testing Library does not look into shadow roots.
    if (shadow && ['role', 'label', 'text'].includes(step.kind)) return null;
    const findBy = i === locator.steps.length - 1 ? 'findBy' : 'findAllBy';
    switch (step.kind) {
      case 'css':
        if (!search(step.value)) return null;
        break;
      case 'testid': {
        const css = testIdCss(step.id, attr);
        if (!css) return null;
        search(css);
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
        calls.push(`${findBy}Text(holds(${textPattern(step.text, step.exact)}), { ignore: 'head *, script, style' })`);
        break;
      case 'filter': {
        const pattern = typeof step.hasText === 'string' ? `/${escapeRegex(step.hasText)}/i` : formatMatch(step.hasText);
        calls.push(`filter((_, el) => ${pattern}.test(el.textContent))`);
        break;
      }
      case 'frame':
        calls.push("its('0.contentDocument')", "should((doc) => expect(doc.body.childElementCount).to.be.above(0))");
        break;
      case 'nth':
        calls.push(`eq(${step.index})`);
        break;
      case 'xpath':
        return null;
    }
  }
  return { code: `cy.${calls.join('.')}`, library };
}

function cypress(locators: Locator[], attr: string, shadow: boolean): string {
  const calls = locators.map((locator) => cypressCall(locator, attr, shadow)).filter((call) => call !== null);
  const [primary, ...others] = calls;
  if (!primary && shadow) return '// The target is in a shadow root, and none of the recommended locators can be written for Cypress there.\n// Add a test id or an id to the target and run again.\n';
  if (!primary) return '// The recommended locators are XPath only, which Cypress does not support without a plugin.\n';
  const lines: string[] = [];
  if (calls.length < locators.length) {
    lines.push(shadow
      ? '// Some locators are left out: in a shadow root Cypress can use plain CSS only.'
      : '// XPath locators are left out: Cypress needs a plugin for them.');
  }
  if (calls.some((call) => call.library)) lines.push('// findBy… commands come from @testing-library/cypress', '');
  if (calls.some((call) => call.code.includes('holds('))) {
    lines.push(
      '// The smallest element with the text, also when the text is spread over several tags.',
      'const holds = (text) => (_, el) =>',
      '  text.test(el.textContent) && ![...el.children].some((child) => text.test(child.textContent));',
      '',
    );
  }
  lines.push(`${primary.code}.should('have.length', 1);`);
  if (others.length) lines.push('', '// Alternatives if that one stops working:', ...others.map((call) => `// ${call.code}`));
  return `${lines.join('\n')}\n`;
}

function plainQuery(locator: Locator, attr: string, shadow: boolean): string | null {
  let root = 'document';
  let parts: string[] = [];
  const all = (): string => {
    const css = parts.join(' ');
    if (!shadow) return root === 'document' ? `[...document.querySelectorAll(${quote(css)})]` : `all(${root}, ${quote(css)})`;
    return `all(${root}, ${(shadowParts(css) ?? []).map(quote).join(', ')})`;
  };
  for (const [i, step] of (locator.steps as Step[]).entries()) {
    const css = step.kind === 'css' ? step.value : step.kind === 'testid' ? testIdCss(step.id, attr) : null;
    const before = locator.steps[i - 1];
    const starts = !before || before.kind === 'frame';
    if (step.kind === 'frame') {
      root = `frame(${all()})`;
      parts = [];
    } else if (css !== null) {
      const alone = starts && (i === locator.steps.length - 1 || locator.steps[i + 1]?.kind === 'frame');
      if (css.includes(',') && !alone) return null;
      if (shadow && !shadowParts(css)) return null;
      parts.push(css);
    } else if (step.kind === 'xpath' && starts && i === locator.steps.length - 1) {
      return root === 'document' ? `byXPath(${quote(step.value)})` : `byXPath(${quote(step.value)}, ${root})`;
    } else return null;
  }
  return all();
}

function javascript(locators: Locator[], attr: string, shadow: boolean): string {
  const queries = locators.map((locator) => plainQuery(locator, attr, shadow)).filter((query) => query !== null);
  if (queries.length === 0) return '// None of the recommended locators can be written as plain CSS or XPath.\n';
  const lines: string[] = [];
  if (queries.length < locators.length) {
    lines.push(shadow
      ? '// Locators that plain CSS cannot express across a shadow root are left out here.'
      : '// Role, label and text locators have no plain DOM equivalent, so they are left out here.', '');
  }
  const framed = queries.some((query) => query.includes('frame('));
  if (framed) {
    lines.push(
      '// Works only for iframes of the same origin. Gives an empty page when there is not exactly one.',
      'function frame(found) {',
      "  return (found.length === 1 && found[0].contentDocument) || document.implementation.createHTMLDocument('');",
      '}',
      '',
    );
  }
  if (shadow && queries.some((query) => query.includes('all('))) {
    lines.push(
      '// Looks for each selector inside the results of the one before, shadow roots included.',
      'function all(root, ...selectors) {',
      '  const inside = (from) => [from, from.shadowRoot].filter(Boolean)',
      "    .flatMap((at) => [...at.querySelectorAll('*')])",
      '    .flatMap((el) => [el, ...(el.shadowRoot ? inside(el.shadowRoot) : [])]);',
      '  let found = [root];',
      '  for (const css of selectors) found = [...new Set(found.flatMap(inside))].filter((el) => el.matches(css));',
      '  return found;',
      '}',
      '',
    );
  } else if (framed) {
    lines.push('const all = (root, css) => [...root.querySelectorAll(css)];', '');
  }
  if (queries.some((query) => query.startsWith('byXPath'))) {
    lines.push(
      `function byXPath(path${framed ? ', root = document' : ''}) {`,
      `  const result = ${framed ? 'root.evaluate(path, root' : 'document.evaluate(path, document'}, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);`,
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
