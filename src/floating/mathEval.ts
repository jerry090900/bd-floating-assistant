/**
 * Small, fast offline math evaluator.
 *
 * It answers a whole short expression locally, before any network call, so
 * "18% of 2450" or "(1200 + 350) / 3" costs no tokens and no internet.
 *
 * Supported: + - * / ^, parentheses, decimals, unary minus and `%` as a
 * postfix percent (or as "x % of y"). Everything else returns null, so a
 * normal question never turns into a wrong number.
 *
 * Mirrors nothing in Kotlin: the overlay asks the host, so this module is the
 * only copy of the rule.
 */

const PREFIX =
  /^(?:what(?:'s| is)|calculate|compute|evaluate|solve|math:?)\s+/i;
const TRAILING = /[\s?=.!]+$/;

/** Strip filler words and leave a possible expression. */
export function normalizeMathInput(text: string): string {
  let clean = typeof text === 'string' ? text.trim() : '';
  if (!clean) {
    return '';
  }
  clean = clean.replace(TRAILING, '');
  clean = clean.replace(PREFIX, '');
  clean = clean.replace(TRAILING, '');
  return clean.replace(/\s+/g, ' ').trim();
}

type Token =
  | { kind: 'number'; value: number }
  | { kind: 'op'; value: string };

function tokenize(input: string): Token[] | null {
  const tokens: Token[] = [];
  let index = 0;
  while (index < input.length) {
    const char = input[index];
    if (char === ' ') {
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      let raw = '';
      while (index < input.length && /[0-9.]/.test(input[index])) {
        raw += input[index];
        index += 1;
      }
      if ((raw.match(/\./g) ?? []).length > 1 || raw === '.') {
        return null;
      }
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        return null;
      }
      tokens.push({ kind: 'number', value });
      continue;
    }
    if ('+-*/^%()'.includes(char)) {
      tokens.push({ kind: 'op', value: char });
      index += 1;
      continue;
    }
    const rest = input.slice(index).toLowerCase();
    const of = /^of\b/.exec(rest);
    if (of) {
      tokens.push({ kind: 'op', value: '*' });
      index += of[0].length;
      continue;
    }
    const by = /^(?:percent of|per cent of)\b/.exec(rest);
    if (by) {
      tokens.push({ kind: 'op', value: '*' });
      tokens.push({ kind: 'number', value: 0.01 });
      index += by[0].length;
      continue;
    }
    // Any other letter means this is a sentence, not math.
    return null;
  }
  return tokens;
}

class Parser {
  private position = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): number | null {
    const value = this.expression();
    if (value === null || this.position !== this.tokens.length) {
      return null;
    }
    return value;
  }

  private peek(): Token | null {
    return this.tokens[this.position] ?? null;
  }

  private eat(value: string): boolean {
    const token = this.peek();
    if (token && token.kind === 'op' && token.value === value) {
      this.position += 1;
      return true;
    }
    return false;
  }

  private expression(): number | null {
    let left = this.term();
    if (left === null) {
      return null;
    }
    while (true) {
      if (this.eat('+')) {
        const right = this.term();
        if (right === null) {
          return null;
        }
        left += right;
      } else if (this.eat('-')) {
        const right = this.term();
        if (right === null) {
          return null;
        }
        left -= right;
      } else {
        return left;
      }
    }
  }

  private term(): number | null {
    let left = this.power();
    if (left === null) {
      return null;
    }
    while (true) {
      if (this.eat('*')) {
        const right = this.power();
        if (right === null) {
          return null;
        }
        left *= right;
      } else if (this.eat('/')) {
        const right = this.power();
        if (right === null || right === 0) {
          return null;
        }
        left /= right;
      } else {
        return left;
      }
    }
  }

  private power(): number | null {
    const base = this.unary();
    if (base === null) {
      return null;
    }
    if (this.eat('^')) {
      const exponent = this.power();
      if (exponent === null) {
        return null;
      }
      const value = Math.pow(base, exponent);
      return Number.isFinite(value) ? value : null;
    }
    return base;
  }

  private unary(): number | null {
    if (this.eat('-')) {
      const value = this.unary();
      return value === null ? null : -value;
    }
    if (this.eat('+')) {
      return this.unary();
    }
    return this.postfix();
  }

  private postfix(): number | null {
    let value = this.primary();
    if (value === null) {
      return null;
    }
    while (this.eat('%')) {
      value /= 100;
    }
    return value;
  }

  private primary(): number | null {
    if (this.eat('(')) {
      const value = this.expression();
      if (value === null || !this.eat(')')) {
        return null;
      }
      return value;
    }
    const token = this.peek();
    if (!token || token.kind !== 'number') {
      return null;
    }
    this.position += 1;
    return token.value;
  }
}

/** Round to 6 decimals and drop trailing zeros: 441, 0.125, 12.5. */
export function formatMathResult(value: number): string {
  if (!Number.isFinite(value)) {
    return '';
  }
  const rounded = Math.round(value * 1e6) / 1e6;
  if (Number.isInteger(rounded)) {
    return String(rounded);
  }
  return rounded.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

/**
 * Answer a whole short math prompt, for example "250 * 14" or
 * "18% of 2450". Returns the plain result, or null when the text is not a
 * pure expression.
 */
export function evaluateMath(text: string): string | null {
  const clean = normalizeMathInput(text);
  if (!clean || clean.length > 80) {
    return null;
  }
  // A calculation needs a number and an operator.
  if (!/[0-9]/.test(clean) || !/[+\-*/^%]|of\b/i.test(clean)) {
    return null;
  }
  const tokens = tokenize(clean);
  if (!tokens || tokens.length < 3) {
    return null;
  }
  const value = new Parser(tokens).parse();
  if (value === null) {
    return null;
  }
  const formatted = formatMathResult(value);
  if (!formatted) {
    return null;
  }
  // Keep the answer short and readable; huge results are left to the model.
  return formatted.length > 18 ? null : formatted;
}
