/** A string (loose or exact) or a regular expression. */
export type TextMatch = string | { regex: string; flags: string };

export type Step =
  | { kind: 'css'; value: string }
  | { kind: 'xpath'; value: string }
  | { kind: 'role'; role: string; name?: TextMatch; exact?: boolean; level?: number }
  | { kind: 'label'; text: TextMatch; exact?: boolean }
  | { kind: 'text'; text: TextMatch; exact?: boolean }
  | { kind: 'testid'; id: TextMatch }
  | { kind: 'filter'; hasText: TextMatch }
  | { kind: 'nth'; index: number }
  /** Goes into the iframe found by the steps before it. */
  | { kind: 'frame' };

/** One or more steps, each searched inside the results of the one before. */
export interface Locator {
  steps: Step[];
}

export class LocatorSyntaxError extends Error {
  override name = 'LocatorSyntaxError';
}

/**
 * Reads a locator from text. Accepted forms:
 *   CSS            .card > button     (or css=.card > button)
 *   XPath          //button[1]        (or xpath=//button[1])
 *   Playwright     getByRole('button', { name: 'Save' })
 *                  getByRole('listitem').filter({ hasText: 'Blue' }).getByRole('button')
 *                  frameLocator('#payment').getByLabel('Card number')
 */
export function parseLocator(input: string): Locator {
  const text = input.trim().replace(/;$/, '').trim();
  if (!text) throw new LocatorSyntaxError('The locator is empty');
  if (/^css=/i.test(text)) return { steps: [{ kind: 'css', value: text.slice(4).trim() }] };
  if (/^xpath=/i.test(text)) return { steps: [{ kind: 'xpath', value: text.slice(6).trim() }] };
  if (/^(\/\/?|\(\s*\/|\.\/)/.test(text)) return { steps: [{ kind: 'xpath', value: text }] };
  if (/^(await\s+)?(page\.)?(getBy[A-Z]\w*|locator|frameLocator)\s*\(/.test(text)) {
    return new CallParser(text.replace(/^await\s+/, '').replace(/^page\./, '')).parse();
  }
  return { steps: [{ kind: 'css', value: text }] };
}

type Value = TextMatch | number | boolean | { [key: string]: Value };

function isMatch(value: Value | undefined): value is TextMatch {
  return typeof value === 'string' || (typeof value === 'object' && 'regex' in value);
}

/** Reads the small part of JavaScript needed for a chain of locator calls. */
class CallParser {
  private pos = 0;
  constructor(private readonly src: string) {}

  parse(): Locator {
    const steps: Step[] = [];
    do {
      const name = this.word();
      steps.push(...this.toSteps(name, this.args()));
      this.space();
    } while (this.take('.'));
    if (steps.at(-1)?.kind === 'frame') this.fail('say what to look for inside the frame');
    if (this.pos < this.src.length) this.fail(`unexpected "${this.src.slice(this.pos, this.pos + 12)}"`);
    return { steps };
  }

  private toSteps(call: string, args: Value[]): Step[] {
    const [first, second] = args;
    const options = (allowed: string[], value: Value | undefined = second) => {
      if (value === undefined) return {} as Record<string, Value>;
      if (typeof value !== 'object' || 'regex' in value) this.fail(`${call} options must be an object`);
      const unknown = Object.keys(value).find((key) => !allowed.includes(key));
      if (unknown) this.fail(`${call} option "${unknown}" is not supported`);
      return value as Record<string, Value>;
    };
    const match = (value: Value | undefined): TextMatch => {
      if (!isMatch(value)) this.fail(`${call} needs a string or a regular expression`);
      return value;
    };
    const exact = (o: Record<string, Value>) => (o.exact === true ? { exact: true } : {});
    switch (call) {
      case 'getByRole': {
        if (typeof first !== 'string') this.fail('getByRole needs a role name');
        const o = options(['name', 'exact', 'level']);
        return [{
          kind: 'role',
          role: first,
          ...(o.name === undefined ? {} : { name: match(o.name) }),
          ...exact(o),
          ...(typeof o.level === 'number' ? { level: o.level } : {}),
        }];
      }
      case 'getByLabel':
        return [{ kind: 'label', text: match(first), ...exact(options(['exact'])) }];
      case 'getByText':
        return [{ kind: 'text', text: match(first), ...exact(options(['exact'])) }];
      case 'getByTestId':
        return [{ kind: 'testid', id: match(first) }];
      case 'locator': {
        if (typeof first !== 'string') this.fail('locator needs a selector string');
        const o = options(['hasText']);
        const inner = parseLocator(first).steps;
        return o.hasText === undefined ? inner : [...inner, { kind: 'filter', hasText: match(o.hasText) }];
      }
      case 'filter': {
        const o = options(['hasText'], first);
        return [{ kind: 'filter', hasText: match(o.hasText) }];
      }
      case 'frameLocator':
        if (typeof first !== 'string') this.fail('frameLocator needs a selector string');
        return [...parseLocator(first).steps, { kind: 'frame' }];
      case 'contentFrame':
        return [{ kind: 'frame' }];
      case 'first':
        return [{ kind: 'nth', index: 0 }];
      case 'last':
        return [{ kind: 'nth', index: -1 }];
      case 'nth':
        if (typeof first !== 'number') this.fail('nth needs a number');
        return [{ kind: 'nth', index: first }];
      default:
        return this.fail(`${call}() is not supported`);
    }
  }

  private fail(message: string): never {
    throw new LocatorSyntaxError(`Could not read the locator: ${message}`);
  }

  private space() {
    while (/\s/.test(this.src.charAt(this.pos))) this.pos++;
  }

  private take(ch: string): boolean {
    this.space();
    if (this.src.charAt(this.pos) !== ch) return false;
    this.pos++;
    return true;
  }

  private word(): string {
    this.space();
    const found = /^[A-Za-z_$][\w$]*/.exec(this.src.slice(this.pos))?.[0];
    if (!found) this.fail('expected a name');
    this.pos += found.length;
    return found;
  }

  private args(): Value[] {
    if (!this.take('(')) this.fail('expected "("');
    const out: Value[] = [];
    while (!this.take(')')) {
      out.push(this.value());
      if (!this.take(',')) {
        if (!this.take(')')) this.fail('expected ")"');
        break;
      }
    }
    return out;
  }

  private value(): Value {
    this.space();
    const ch = this.src.charAt(this.pos);
    if (ch === "'" || ch === '"' || ch === '`') return this.string(ch);
    if (ch === '/') return this.regex();
    if (ch === '{') return this.object();
    const number = /^-?\d+/.exec(this.src.slice(this.pos))?.[0];
    if (number) {
      this.pos += number.length;
      return Number(number);
    }
    const word = this.word();
    if (word === 'true') return true;
    if (word === 'false') return false;
    return this.fail(`"${word}" is not a plain value`);
  }

  private string(quote: string): string {
    let out = '';
    for (this.pos++; this.pos < this.src.length; this.pos++) {
      const ch = this.src.charAt(this.pos);
      if (ch === quote) {
        this.pos++;
        return out;
      }
      if (ch === '\\') {
        const next = this.src.charAt(++this.pos);
        out += next === 'n' ? '\n' : next === 't' ? '\t' : next;
      } else {
        out += ch;
      }
    }
    return this.fail('a string is not closed');
  }

  private regex(): TextMatch {
    let body = '';
    let inClass = false;
    for (this.pos++; this.pos < this.src.length; this.pos++) {
      const ch = this.src.charAt(this.pos);
      if (ch === '\\') {
        body += ch + this.src.charAt(++this.pos);
        continue;
      }
      if (ch === '[') inClass = true;
      if (ch === ']') inClass = false;
      if (ch === '/' && !inClass) {
        this.pos++;
        const flags = /^[a-z]*/.exec(this.src.slice(this.pos))?.[0] ?? '';
        this.pos += flags.length;
        try {
          new RegExp(body, flags);
        } catch (error) {
          this.fail((error as Error).message);
        }
        return { regex: body, flags: flags.replace(/[gy]/g, '') };
      }
      body += ch;
    }
    return this.fail('a regular expression is not closed');
  }

  private object(): { [key: string]: Value } {
    this.take('{');
    const out: { [key: string]: Value } = {};
    while (!this.take('}')) {
      this.space();
      const ch = this.src.charAt(this.pos);
      const key = ch === "'" || ch === '"' ? this.string(ch) : this.word();
      if (!this.take(':')) this.fail('expected ":"');
      out[key] = this.value();
      if (!this.take(',')) {
        if (!this.take('}')) this.fail('expected "}"');
        break;
      }
    }
    return out;
  }
}

export function quote(text: string): string {
  return `'${text.replace(/[\\']/g, '\\$&').replace(/\n/g, '\\n')}'`;
}

export function formatMatch(match: TextMatch): string {
  return typeof match === 'string' ? quote(match) : `/${match.regex}/${match.flags}`;
}

export function formatStep(step: Step): string {
  switch (step.kind) {
    case 'css':
      return `locator(${quote(step.value)})`;
    case 'xpath':
      return `locator(${quote(`xpath=${step.value}`)})`;
    case 'role': {
      const options = [
        step.name === undefined ? '' : `name: ${formatMatch(step.name)}`,
        step.exact ? 'exact: true' : '',
        step.level === undefined ? '' : `level: ${step.level}`,
      ].filter(Boolean);
      return `getByRole(${quote(step.role)}${options.length ? `, { ${options.join(', ')} }` : ''})`;
    }
    case 'label':
      return `getByLabel(${formatMatch(step.text)}${step.exact ? ', { exact: true }' : ''})`;
    case 'text':
      return `getByText(${formatMatch(step.text)}${step.exact ? ', { exact: true }' : ''})`;
    case 'testid':
      return `getByTestId(${formatMatch(step.id)})`;
    case 'filter':
      return `filter({ hasText: ${formatMatch(step.hasText)} })`;
    case 'frame':
      return 'contentFrame()';
    case 'nth':
      return step.index === 0 ? 'first()' : step.index === -1 ? 'last()' : `nth(${step.index})`;
  }
}

/** Short text form. A single CSS or XPath step is shown as the bare selector. */
export function formatLocator(locator: Locator): string {
  const only = locator.steps.length === 1 ? locator.steps[0] : undefined;
  if (only?.kind === 'css') return only.value;
  if (only?.kind === 'xpath') return /^(\/|\(\s*\/|\.\/)/.test(only.value) ? only.value : `xpath=${only.value}`;
  return formatSteps(locator.steps);
}

/** The steps as Playwright calls. CSS followed by a frame step is written as frameLocator('…'). */
export function formatSteps(steps: readonly Step[]): string {
  const calls: string[] = [];
  steps.forEach((step, i) => {
    if (step.kind === 'frame' && steps[i - 1]?.kind === 'css') return;
    calls.push(step.kind === 'css' && steps[i + 1]?.kind === 'frame' ? `frameLocator(${quote(step.value)})` : formatStep(step));
  });
  return calls.join('.');
}
