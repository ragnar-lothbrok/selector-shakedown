import listing from '../examples/shop-listing.html?raw';
import product from '../examples/product-page.html?raw';
import signup from '../examples/signup-form.html?raw';
import helpDesk from '../examples/help-desk.html?raw';
import { chainOf, elementAt, pathTo, tagOf } from '../src/engine/dom.js';
import {
  DEFAULT_RUNS, MAX_RUNS, MUTATIONS, Resolver, exportSnippets, parseLocator, parseRules, replayTrial, shakedownSteps,
  type LocatorReport, type Mutation, type Outcome, type Report, type Snippets, type Tally, type Trial,
} from '../src/engine/index.js';
import { containsAcross } from '../src/engine/tree.js';
import { draggedFile, readHtmlFile } from './files.js';
import { PageFrame, loadPage } from './frame.js';
import { SHARE_PREFIX, ShareError, decodeTest, makeLink } from './share.js';

const SAMPLES: Record<string, { html: string; target: string }> = {
  'shop-listing': { html: listing, target: 'li:nth-child(2) button' },
  'product-page': { html: product, target: '#add-to-cart' },
  'signup-form': { html: signup, target: 'input[name="email"]' },
  'help-desk': { html: helpDesk, target: "locator('ticket-card').nth(1).getByTestId('reply')" },
};
const MAX_HTML = 2_000_000;
const MAX_FAILURES_SHOWN = 8;
const OUTCOME_TEXT: Record<Outcome, string> = {
  survived: 'found the target', missing: 'found nothing', ambiguous: 'found several', wrong: 'found the wrong element',
};
const OUTCOMES: Outcome[] = ['survived', 'missing', 'ambiguous', 'wrong'];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

type Child = Node | string | null | false;
function h(tag: string, props: Record<string, string | EventListener | null> = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null) continue;
    if (typeof value === 'function') el.addEventListener(key, value);
    else el.setAttribute(key, value);
  }
  el.append(...children.filter((child): child is Node | string => child !== null && child !== false));
  return el;
}

const preview = new PageFrame($<HTMLIFrameElement>('preview'));
const replayFrame = new PageFrame($<HTMLIFrameElement>('replay-frame'));
const output = $('output');
const progress = $<HTMLProgressElement>('progress');

let page: Document = loadPage('').doc;
let target: Element | null = null;
let runId = 0;
/** What the page was loaded from, kept so that a link can carry it. */
let source: { html: string; sample: string | null } = { html: '', sample: null };
/** The user's rules as used by the last run, so that "See page" rebuilds the same change. */
let rules: Mutation[] = [];

// --- Page and target ---------------------------------------------------

async function openPage(html: string, sample: string | null, restore?: { target: number[] | null }): Promise<void> {
  const loaded = loadPage(html);
  page = loaded.doc;
  source = { html, sample };
  clearLink();
  document.querySelectorAll<HTMLElement>('[data-sample]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.sample === sample));
  });
  const { removed, emptyFrames } = loaded;
  $('page-note').textContent = [
    removed.length ? `Removed for safety: ${removed.slice(0, 8).join(', ')}${removed.length > 8 ? ' and more' : ''}. Positions can differ from the live page.` : '',
    emptyFrames ? `${emptyFrames === 1 ? 'One iframe is' : `${emptyFrames} iframes are`} empty here, because HTML does not include what an iframe loads.` : '',
  ].filter(Boolean).join(' ');
  await preview.show(page);
  if (sample && !restore) {
    $<HTMLTextAreaElement>('custom').value = '';
    $<HTMLInputElement>('only-own').checked = false;
  }
  const kept = restore?.target ? elementAt(page, restore.target) : null;
  const start = restore ? (kept && containsAcross(page.body, kept) && kept !== page.body ? kept : null) : sample ? (new Resolver(page).find(parseLocator(SAMPLES[sample]?.target ?? 'body'))[0] ?? null) : null;
  if (start) await select(start, true);
  else clearTarget(page.body.querySelector('*') ? 'Click an element in the page to start.' : 'This page has no elements to test.');
}

function clearTarget(message: string) {
  target = null;
  runId++;
  setRunning(null);
  progress.hidden = true;
  $('crumbs').replaceChildren();
  output.replaceChildren(h('p', { class: 'state' }, message));
  showOnRig(null, null);
}

async function select(el: Element, scroll = false): Promise<void> {
  target = el;
  const chain = chainOf(el).reverse();
  $('crumbs').replaceChildren(
    ...chain.map((item) =>
      h('button', { type: 'button', 'aria-pressed': String(item === el), click: () => void select(item) }, tagOf(item)),
    ),
  );
  await preview.mark([{ path: pathTo(el), as: 'target' }], scroll);
  await run();
}

/** A click on an icon or a word inside a button means the button. */
function clickable(el: Element): Element {
  return el.closest('button, a[href], select, [role="button"], [role="link"]') ?? el;
}

// --- Running -----------------------------------------------------------

async function run(): Promise<void> {
  if (!target) return;
  const id = ++runId;
  const testId = $<HTMLInputElement>('testid').value.trim() || 'data-testid';
  const runs = Math.trunc(Number($<HTMLInputElement>('runs').value));
  if (!/^[a-zA-Z_][\w-]*$/.test(testId)) return fail('The test id attribute is not a valid attribute name.');
  if (!(runs >= 1 && runs <= MAX_RUNS)) return fail(`Runs per change must be from 1 to ${MAX_RUNS}.`);
  const rulesText = $<HTMLTextAreaElement>('rules').value.trim();
  try {
    rules = rulesText ? parseRules(JSON.parse(rulesText)) : [];
  } catch (error) {
    $<HTMLDetailsElement>('rules-box').open = true;
    return fail(`Your change rules: ${error instanceof SyntaxError ? `not valid JSON (${error.message})` : error instanceof Error ? error.message : String(error)}`);
  }
  const locators = $<HTMLTextAreaElement>('custom').value.split('\n').map((line) => line.trim()).filter(Boolean);
  const onlyOwn = $<HTMLInputElement>('only-own').checked;
  if (onlyOwn && !locators.length) return fail('Add a locator of your own, or switch off "Test only my own locators".');
  const off = changesOff();
  const mutations = [...MUTATIONS, ...rules].map((m) => m.id).filter((id) => !off.includes(id));
  if (!mutations.length) return fail('Every kind of change is switched off. Switch at least one on.');
  progress.hidden = false;
  progress.value = 0;
  try {
    const steps = shakedownSteps(page, target, {
      extraMutations: rules,
      mutations,
      generate: !onlyOwn,
      seed: $<HTMLInputElement>('seed').value || 'shakedown',
      runs,
      testIdAttribute: testId,
      locators,
    });
    let pauseAt = performance.now() + 24;
    for (;;) {
      const step = steps.next();
      if (step.done) {
        setRunning(null);
        renderReport(step.value, testId);
        break;
      }
      if (performance.now() > pauseAt) {
        progress.value = step.value;
        setRunning(mutations[Math.min(mutations.length - 1, Math.floor(step.value * mutations.length))] ?? null);
        await new Promise((resolve) => setTimeout(resolve));
        if (id !== runId) return;
        pauseAt = performance.now() + 24;
      }
    }
    progress.hidden = true;
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

// --- The rig -------------------------------------------------------------

/** What fits under an actuator. The full label follows for screen readers and as a tooltip. */
const SHORT: Record<string, string> = {
  'rehash-classes': 'Hashes', 'regenerate-ids': 'Ids', 'rename-names': 'Rename', wrap: 'Wrap', 'reorder-siblings': 'Reorder',
  'insert-sibling': 'Insert', 'edit-text': 'Text', 'remove-attribute': 'Attribute', combined: 'Several',
};
/** 1 to 9 for the built-in changes, R1 and on for the user's rules. Also used as column heads in the report. */
function changeNumber(id: string): string {
  const index = MUTATIONS.findIndex((m) => m.id === id);
  return index >= 0 ? String(index + 1) : `R${rules.findIndex((m) => m.id === id) + 1}`;
}

/** Fills from the bottom with what survived, and stacks what went wrong on top. */
function gauge(tally: Tally | undefined): HTMLElement {
  return h('span', { class: 'gauge' }, ...OUTCOMES.map((outcome) => (tally?.[outcome] ? h('i', { class: outcome, style: `flex:${tally[outcome]}` }) : null)));
}

/** Shows on the actuators how one locator did under each change. */
function showOnRig(r: LocatorReport | null, report: Report | null) {
  document.querySelectorAll<HTMLElement>('.actuator').forEach((actuator) => {
    actuator.querySelector('.gauge')?.replaceWith(gauge(r?.byMutation[actuator.dataset.change ?? '']));
  });
  $('gauge-note').replaceChildren(...(r && report ? ['The gauges show ', h('code', {}, r.text), ` under each kind of change.`] : ['Each gauge is one kind of change.']));
}

/** The platform shakes while trials run, pushed by the actuator whose turn it is. */
function setRunning(change: string | null) {
  document.querySelector('.rig')?.classList.toggle('running', change !== null);
  document.querySelectorAll<HTMLElement>('.actuator').forEach((a) => a.classList.toggle('pushing', a.dataset.change === change));
}

/** Ids of the built-in changes the user switched off. */
const changesOff = () =>
  Array.from($('changes').querySelectorAll<HTMLInputElement>('input')).filter((box) => !box.checked).map((box) => box.value);

function showChangeCount() {
  $('changes-count').textContent = `${MUTATIONS.length - changesOff().length} of ${MUTATIONS.length} are on`;
}

function setChangesOff(ids: string[]) {
  $('changes').querySelectorAll<HTMLInputElement>('input').forEach((box) => (box.checked = !ids.includes(box.value)));
  showChangeCount();
}

function fail(message: string) {
  progress.hidden = true;
  setRunning(null);
  output.replaceChildren(h('p', { class: 'state error' }, message));
  showOnRig(null, null);
}

// --- Results -----------------------------------------------------------

const percent = (part: number, whole: number) => `${Math.round((100 * part) / whole)}%`;

function renderReport(report: Report, testId: string) {
  const trials = report.trials.length;
  const skipped = report.mutations.filter((m) => m.trials === 0);
  if (report.tested.length === 0) {
    showOnRig(null, null);
    output.replaceChildren(h('p', { class: 'state' }, 'No locator finds this element alone. Try one of its parents, or add a locator of your own.'), rejected(report) ?? '');
    return;
  }
  if (trials === 0) {
    showOnRig(null, null);
    output.replaceChildren(h('p', { class: 'state' }, 'There is nothing on this page that the changes could act on.'));
    return;
  }
  output.replaceChildren(
    recommendation(report, testId),
    h('p', { class: 'legend' }, ...OUTCOMES.map((o) => h('span', { class: `key ${o}` }, o === 'ambiguous' ? 'found several (Playwright stops, querySelector takes the first)' : OUTCOME_TEXT[o]))),
    h('div', { class: 'row heads' }, h('span', {}, 'Survived'), h('span', {}, 'Locator'),
      h('span', { class: 'gauges', 'aria-hidden': 'true' }, ...ran(report).map((m) => h('span', { title: m.label }, changeNumber(m.id))))),
    h('ul', { class: 'locators' }, ...report.tested.map((r) => h('li', {}, locatorRow(r, report)))),
    skipped.length
      ? h('p', { class: 'hint' }, `Not applied, because this page has nothing for them to change: ${skipped.map((m) => m.label.toLowerCase()).join(', ')}.`)
      : '',
    rejected(report) ?? '',
  );
  showOnRig(report.recommendation?.primary ?? report.tested[0] ?? null, report);
}

/** The kinds of change that had something to do on this page. */
const ran = (report: Report) => report.mutations.filter((m) => m.trials > 0);

function recommendation(report: Report, testId: string): HTMLElement {
  const pick = report.recommendation;
  if (!pick) {
    return h('div', { class: 'pick' }, h('h3', {}, 'Nothing to recommend'), h('p', {}, 'Every locator that finds this element either breaks too often or lands on the wrong element too often. A test id or a clear label would help.'));
  }
  const { primary, fallbacks, chain } = pick;
  const row = (term: string, r: LocatorReport) => [h('dt', {}, term), h('dd', {}, h('code', {}, r.text))];
  return h('div', { class: 'pick' },
    h('h3', {}, `Use this: ${percent(primary.survived, primary.trials)} survived, ${wrongText(primary)}`),
    h('dl', {}, ...row('Primary', primary), ...fallbacks.flatMap((f) => row('Fallback', f))),
    fallbacks.length > 0 && h('p', { class: 'hint' }, `Tried in that order, together they find the target in ${chain.survived} of ${chain.trials} changed pages and a wrong element in ${chain.wrong}.`),
    snippetTabs(exportSnippets(pick, { testIdAttribute: testId, shadow: report.targetInShadow, tested: report.tested })),
  );
}

const wrongText = (tally: Tally) => (tally.wrong ? `${tally.wrong} wrong element` : 'never the wrong element');

function snippetTabs(snippets: Snippets): HTMLElement {
  const tabs: Array<[keyof Snippets, string]> = [['playwright', 'Playwright'], ['cypress', 'Cypress'], ['javascript', 'Plain JS']];
  const pre = h('pre', { tabindex: '0', 'aria-label': 'Snippet' });
  const buttons = tabs.map(([key, label]) => h('button', { type: 'button', click: () => show(key) }, label));
  const copy = h('button', { type: 'button', class: 'copy', click: () => void copyText() }, 'Copy');
  const show = (key: keyof Snippets) => {
    pre.textContent = snippets[key].trimEnd();
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(tabs[i]?.[0] === key)));
    copy.textContent = 'Copy';
  };
  const copyText = async () => {
    try {
      await navigator.clipboard.writeText(pre.textContent ?? '');
      copy.textContent = 'Copied';
    } catch {
      getSelection()?.selectAllChildren(pre);
      copy.textContent = 'Selected, press copy';
    }
  };
  show('playwright');
  return h('div', {}, h('div', { class: 'tabs' }, ...buttons, copy), pre);
}

function locatorRow(r: LocatorReport, report: Report): HTMLElement {
  const counts = h('span', { class: 'counts' }, h('b', {}, `${r.survived} of ${r.trials}`), ' survived');
  if (r.wrong) counts.append(' · ', h('span', { class: 'bad' }, `${r.wrong} wrong element`));
  if (r.missing) counts.append(` · ${r.missing} nothing`);
  if (r.ambiguous) counts.append(` · ${r.ambiguous} several`);

  const details = h('details', {}, h('summary', { class: 'row' },
    h('span', { class: 'rate' }, String(Math.round((100 * r.survived) / r.trials)), h('small', {}, '%')),
    h('span', {}, h('code', {}, r.text), r.source === 'custom' && h('span', { class: 'tag' }, 'yours'), counts),
    h('span', { class: 'gauges', 'aria-hidden': 'true' }, ...ran(report).map((m) => gauge(r.byMutation[m.id])))));
  // Built on first open: a long list of failures is rarely needed for every row.
  details.addEventListener('toggle', () => {
    if ((details as HTMLDetailsElement).open) showOnRig(r, report);
    if ((details as HTMLDetailsElement).open && !details.querySelector('.detail')) details.append(detail(r, report));
  });
  return details;
}

function detail(r: LocatorReport, report: Report): HTMLElement {
  const cell = (value: number, bad = false) => h('td', { class: value === 0 ? 'zero' : bad ? 'bad' : null }, String(value));
  const rows = report.mutations.filter((m) => r.byMutation[m.id]).map((m) => {
    const t = r.byMutation[m.id] as Tally;
    return h('tr', {}, h('td', { title: m.description }, h('b', { 'aria-hidden': 'true' }, `${changeNumber(m.id)} `), m.label), cell(t.survived), cell(t.missing), cell(t.ambiguous), cell(t.wrong, true));
  });
  const order: Record<Outcome, number> = { wrong: 0, ambiguous: 1, missing: 2, survived: 3 };
  const failures = report.trials
    .filter((t) => t.hits[r.id]?.outcome !== 'survived')
    .sort((a, b) => order[a.hits[r.id]!.outcome] - order[b.hits[r.id]!.outcome]);
  const list = h('ul', { class: 'failures' }, ...failures.slice(0, MAX_FAILURES_SHOWN).map((t) => failure(r, t)));
  const more = failures.length - MAX_FAILURES_SHOWN;
  const showAll = more > 0 && h('button', {
    type: 'button',
    click: (event) => {
      list.append(...failures.slice(MAX_FAILURES_SHOWN).map((t) => failure(r, t)));
      (event.currentTarget as HTMLElement).remove();
    },
  }, `Show ${more} more`);
  return h('div', { class: 'detail' },
    h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, ...['Change', 'Survived', 'Nothing', 'Several', 'Wrong'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, ...rows))),
    r.ambiguousFirstWrong > 0 && h('p', { class: 'hint' }, `In ${r.ambiguousFirstWrong} of the ${r.ambiguous} "several" cases the first match was not the target.`),
    failures.length ? list : h('p', { class: 'hint' }, 'No failures in this run.'),
    showAll,
  );
}

function failure(r: LocatorReport, trial: Trial): HTMLElement {
  const hit = trial.hits[r.id]!;
  return h('li', { class: hit.outcome },
    h('div', {},
      h('strong', {}, hit.outcome === 'ambiguous' ? `Found ${hit.matches} elements` : OUTCOME_TEXT[hit.outcome].replace(/^f/, 'F')),
      h('div', {}, trial.change),
      hit.found ? h('div', {}, hit.outcome === 'ambiguous' ? 'First: ' : 'Got: ', h('code', {}, hit.found)) : null),
    h('button', { type: 'button', click: () => void openReplay(r, trial) }, 'See page'));
}

async function openReplay(r: LocatorReport, trial: Trial): Promise<void> {
  if (!target) return;
  const copy = replayTrial(page, target, trial, rules);
  const testIdAttribute = $<HTMLInputElement>('testid').value.trim() || 'data-testid';
  const found = new Resolver(copy.doc, { testIdAttribute }).find(r.locator).filter((el) => el !== copy.target);
  $('replay-change').textContent = `${trial.change}.`;
  $('replay-found').hidden = found.length === 0;
  $<HTMLDialogElement>('replay').showModal();
  await replayFrame.show(copy.doc);
  await replayFrame.mark([
    { path: pathTo(copy.target), as: 'target' },
    ...found.map((el) => ({ path: pathTo(el), as: 'found' as const })),
  ], true);
}

function rejected(report: Report): HTMLElement | null {
  if (report.rejected.length === 0) return null;
  const why = ({ baseline }: LocatorReport) => {
    if (baseline.outcome === 'invalid') return baseline.error;
    if (baseline.outcome === 'missing') return 'finds nothing';
    if (baseline.outcome === 'wrong') return `finds a different element, ${baseline.found}`;
    return `finds ${baseline.matches} elements`;
  };
  // Problems with the user's own locators are shown straight away.
  const own = report.rejected.some((r) => r.source === 'custom');
  return h('details', { class: 'rejected', ...(own ? { open: '' } : {}) },
    h('summary', {}, `${report.rejected.length} not tested, because they do not find this element alone`),
    h('ul', {}, ...report.rejected.map((r) => h('li', {}, h('code', {}, r.text), r.source === 'custom' && h('span', { class: 'tag' }, 'yours'), ` ${why(r)}`))));
}

// --- Events ------------------------------------------------------------

$('bank').append(...MUTATIONS.map((m) =>
  h('label', { class: 'actuator', title: `${m.label}. ${m.description}`, 'data-change': m.id },
    h('input', { type: 'checkbox', value: m.id, checked: '', change: showChangeCount }),
    gauge(undefined), h('b', { 'aria-hidden': 'true' }, changeNumber(m.id)),
    h('span', { class: 'short' }, SHORT[m.id] ?? m.id), h('span', { class: 'sr' }, `: ${m.label}`))));
showChangeCount();

document.querySelectorAll<HTMLElement>('[data-sample]').forEach((button) => {
  button.addEventListener('click', () => {
    const name = button.dataset.sample ?? '';
    void openPage(SAMPLES[name]?.html ?? '', name);
  });
});

const paste = $('paste');
$('paste-toggle').addEventListener('click', () => {
  paste.hidden = !paste.hidden;
  $('paste-toggle').setAttribute('aria-expanded', String(!paste.hidden));
  if (!paste.hidden) $('html').focus();
});
paste.addEventListener('submit', (event) => {
  event.preventDefault();
  const html = $<HTMLTextAreaElement>('html').value;
  if (!html.trim()) return void ($('page-note').textContent = 'Paste some HTML first.');
  if (html.length > MAX_HTML) return void ($('page-note').textContent = 'That page is over 2 MB. Paste the part around your element.');
  paste.hidden = true;
  $('paste-toggle').setAttribute('aria-expanded', 'false');
  void openPage(html, null);
});

// --- Files -------------------------------------------------------------

async function openFile(file: File): Promise<void> {
  const result = await readHtmlFile(file);
  if ('error' in result) return void ($('page-note').textContent = result.error);
  paste.hidden = true;
  $('paste-toggle').setAttribute('aria-expanded', 'false');
  await openPage(result.html, null);
}

const fileInput = $<HTMLInputElement>('file');
$('file-open').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  fileInput.value = ''; // so that picking the same file again loads it again
  if (file) void openFile(file);
});

const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files');
function dragOver(event: DragEvent) {
  if (!hasFiles(event)) return;
  event.preventDefault();
  document.body.classList.add('dropping');
}
function dropped(event: DragEvent) {
  document.body.classList.remove('dropping');
  if (!hasFiles(event)) return;
  event.preventDefault(); // a dropped file must not replace the tool
  const file = draggedFile(event.dataTransfer);
  if (file) void openFile(file);
}
document.addEventListener('dragover', dragOver);
document.addEventListener('drop', dropped);
document.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) document.body.classList.remove('dropping');
});
void preview.onFileDrag(dragOver, dropped);
void replayFrame.onFileDrag(dragOver, dropped);

// --- Link to this test -------------------------------------------------

function clearLink() {
  $('share-note').textContent = '';
  $('share-link').hidden = true;
}

$('share').addEventListener('click', () => void (async () => {
  const note = $('share-note');
  const box = $<HTMLTextAreaElement>('share-link');
  clearLink();
  try {
    const link = await makeLink(location.href, {
      sample: source.sample,
      html: source.html,
      target: target ? pathTo(target) : null,
      seed: $<HTMLInputElement>('seed').value,
      runs: Math.min(MAX_RUNS, Math.max(1, Math.trunc(Number($<HTMLInputElement>('runs').value)) || DEFAULT_RUNS)),
      testId: $<HTMLInputElement>('testid').value,
      locators: $<HTMLTextAreaElement>('custom').value,
      rules: $<HTMLTextAreaElement>('rules').value,
      generate: !$<HTMLInputElement>('only-own').checked,
      off: changesOff(),
    });
    try {
      await navigator.clipboard.writeText(link);
      note.textContent = `Link copied (${link.length.toLocaleString('en')} characters).`;
    } catch {
      box.value = link;
      box.hidden = false;
      box.select();
      note.textContent = 'Copy the link below.';
    }
  } catch (error) {
    note.textContent = error instanceof ShareError ? error.message : 'The link could not be made.';
  }
})());

/** Opens the test in the address, if there is one, and takes it out of the address bar again. */
async function openLink(): Promise<boolean> {
  if (!location.hash.startsWith(SHARE_PREFIX)) return false;
  const packed = location.hash.slice(SHARE_PREFIX.length);
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const test = await decodeTest(packed);
    const sample = test.sample !== null && SAMPLES[test.sample] ? test.sample : null;
    if (test.sample !== null && !sample) throw new ShareError('This link names a sample page that this version does not have.');
    $<HTMLInputElement>('seed').value = test.seed;
    $<HTMLInputElement>('runs').value = String(test.runs);
    $<HTMLInputElement>('testid').value = test.testId;
    $<HTMLTextAreaElement>('custom').value = test.locators;
    $<HTMLTextAreaElement>('rules').value = test.rules;
    $<HTMLInputElement>('only-own').checked = !test.generate;
    setChangesOff(test.off);
    $<HTMLDetailsElement>('rules-box').open = test.rules.trim() !== '';
    await openPage(sample ? (SAMPLES[sample]?.html ?? '') : test.html, sample, { target: test.target });
    if (!$('page-note').textContent) $('page-note').textContent = 'Opened from a link.';
    return true;
  } catch (error) {
    await openPage(listing, 'shop-listing');
    $('page-note').textContent = error instanceof ShareError ? error.message : 'This link could not be opened.';
    return true;
  }
}
window.addEventListener('hashchange', () => void openLink());

$('find').addEventListener('submit', (event) => {
  event.preventDefault();
  const error = $('find-error');
  error.textContent = '';
  try {
    const testIdAttribute = $<HTMLInputElement>('testid').value.trim() || 'data-testid';
    const found = new Resolver(page, { testIdAttribute }).find(parseLocator($<HTMLInputElement>('find-input').value));
    const only = found[0];
    if (found.length !== 1 || !only) error.textContent = `That locator matches ${found.length} elements. It has to match one.`;
    else if (!containsAcross(page.body, only) || only === page.body) error.textContent = 'Pick an element inside the page body.';
    else void select(only, true);
  } catch (problem) {
    error.textContent = problem instanceof Error ? problem.message : String(problem);
  }
});

$('options').addEventListener('submit', (event) => {
  event.preventDefault();
  if (target) void run();
  else fail('Click an element in the page first.');
});

$('replay-close').addEventListener('click', () => $<HTMLDialogElement>('replay').close());

void preview.onPick((shown) => {
  const el = elementAt(page, pathTo(shown));
  if (el) void select(clickable(el));
});
void openLink().then((opened) => (opened ? undefined : openPage(listing, 'shop-listing')));
