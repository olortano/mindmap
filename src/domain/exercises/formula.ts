/**
 * Formulas of exercises as data. Only the operators, functions and constants listed here exist, and
 * nothing is ever run as code. The grammar is the one of scripts/lib/expression.ts in mindmap-kb:
 *
 *   sum     = product (("+" | "-") product)*
 *   product = signed (("*" | "/") signed)*
 *   signed  = "-" signed | power
 *   power   = primary ("^" signed)?          so -2^2 is -4 and 2^3^2 is 2^9
 *   primary = number | name | name "(" sum ("," sum)* ")" | "(" sum ")"
 */
export type Formula =
  | NumberFormula
  | { readonly type: 'name'; readonly name: string }
  | { readonly type: 'negate'; readonly operand: Formula }
  | {
      readonly type: 'binary';
      readonly operator: Operator;
      readonly left: Formula;
      readonly right: Formula;
    }
  | { readonly type: 'call'; readonly name: FunctionName; readonly args: readonly Formula[] };

interface NumberFormula {
  readonly type: 'number';
  readonly value: number;
}

export type Operator = '+' | '-' | '*' | '/' | '^';

export type FunctionName =
  | 'sqrt'
  | 'abs'
  | 'exp'
  | 'ln'
  | 'log10'
  | 'log2'
  | 'sin'
  | 'cos'
  | 'tan'
  | 'asin'
  | 'acos'
  | 'atan'
  | 'floor'
  | 'ceil'
  | 'round'
  | 'atan2'
  | 'min'
  | 'max';

export type FormulaErrorCode =
  | 'syntax'
  | 'unknown-function'
  | 'wrong-arity'
  | 'unknown-name'
  | 'division-by-zero'
  | 'not-finite';

export class FormulaError extends Error {
  readonly code: FormulaErrorCode;

  constructor(code: FormulaErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.code = code;
  }
}

interface MathFunction {
  readonly name: FunctionName;
  readonly arity: number;
  readonly apply: (...args: number[]) => number;
}

const unary = (name: FunctionName, apply: (x: number) => number): [string, MathFunction] => [
  name,
  { name, arity: 1, apply: (x = Number.NaN) => apply(x) },
];
const binary = (
  name: FunctionName,
  apply: (x: number, y: number) => number,
): [string, MathFunction] => [
  name,
  { name, arity: 2, apply: (x = Number.NaN, y = Number.NaN) => apply(x, y) },
];

// Maps and not objects, so that a name such as `constructor` finds nothing.
const FUNCTIONS: ReadonlyMap<string, MathFunction> = new Map([
  unary('sqrt', Math.sqrt),
  unary('abs', Math.abs),
  unary('exp', Math.exp),
  unary('ln', Math.log),
  unary('log10', Math.log10),
  unary('log2', Math.log2),
  unary('sin', Math.sin),
  unary('cos', Math.cos),
  unary('tan', Math.tan),
  unary('asin', Math.asin),
  unary('acos', Math.acos),
  unary('atan', Math.atan),
  unary('floor', Math.floor),
  unary('ceil', Math.ceil),
  unary('round', Math.round),
  binary('atan2', Math.atan2),
  binary('min', Math.min),
  binary('max', Math.max),
]);

export const FUNCTION_NAMES: readonly FunctionName[] = [...FUNCTIONS.values()].map(
  ({ name }) => name,
);

const CONSTANTS: ReadonlyMap<string, number> = new Map([
  ['pi', Math.PI],
  ['e', Math.E],
]);

/** Names a parameter cannot have, because in a formula they already mean something else. */
export function isReservedName(name: string): boolean {
  return FUNCTIONS.has(name) || CONSTANTS.has(name);
}

function functionNamed(name: string): MathFunction {
  const found = FUNCTIONS.get(name);
  if (found === undefined) throw new FormulaError('unknown-function', name);
  return found;
}

interface Token {
  readonly type: 'number' | 'name' | 'symbol' | 'end';
  readonly text: string;
}

const END: Token = { type: 'end', text: 'the end' };

function tokenize(source: string): Token[] {
  const pattern =
    /\s*(?:(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([A-Za-z][A-Za-z0-9_]*)|([-+*/^(),]))|\s+$/y;
  const tokens: Token[] = [];
  while (pattern.lastIndex < source.length) {
    const at = pattern.lastIndex;
    const match = pattern.exec(source);
    if (match === null) throw new FormulaError('syntax', `unexpected text after position ${at}`);
    const [, number, name, symbol] = match;
    if (number !== undefined) tokens.push({ type: 'number', text: number });
    else if (name !== undefined) tokens.push({ type: 'name', text: name });
    else if (symbol !== undefined) tokens.push({ type: 'symbol', text: symbol });
  }
  return tokens;
}

export function parseFormula(source: string): Formula {
  const tokens = tokenize(source);
  let position = 0;

  const peek = (): Token => tokens[position] ?? END;
  const take = <S extends string>(...symbols: readonly S[]): S | null => {
    const { type, text } = peek();
    const symbol = type === 'symbol' ? symbols.find((candidate) => candidate === text) : undefined;
    if (symbol === undefined) return null;
    position += 1;
    return symbol;
  };
  const expectClosing = () => {
    if (take(')') === null) throw new FormulaError('syntax', `expected ")", found ${peek().text}`);
  };

  function parseSum(): Formula {
    let left = parseProduct();
    for (let operator = take('+', '-'); operator !== null; operator = take('+', '-')) {
      left = { type: 'binary', operator, left, right: parseProduct() };
    }
    return left;
  }
  function parseProduct(): Formula {
    let left = parseSigned();
    for (let operator = take('*', '/'); operator !== null; operator = take('*', '/')) {
      left = { type: 'binary', operator, left, right: parseSigned() };
    }
    return left;
  }
  function parseSigned(): Formula {
    return take('-') === null ? parsePower() : { type: 'negate', operand: parseSigned() };
  }
  function parsePower(): Formula {
    const base = parsePrimary();
    const operator = take('^');
    return operator === null
      ? base
      : { type: 'binary', operator, left: base, right: parseSigned() };
  }
  function parsePrimary(): Formula {
    if (take('(') !== null) {
      const inner = parseSum();
      expectClosing();
      return inner;
    }
    const { type, text } = peek();
    position += 1;
    if (type === 'number') return number(Number(text), text);
    if (type !== 'name') throw new FormulaError('syntax', `expected a value, found ${text}`);
    return take('(') === null ? { type: 'name', name: text } : parseCall(text);
  }
  function parseCall(text: string): Formula {
    const { name, arity } = functionNamed(text);
    const args = [parseSum()];
    while (take(',') !== null) args.push(parseSum());
    expectClosing();
    if (args.length !== arity) {
      throw new FormulaError('wrong-arity', `${name} takes ${arity}, got ${args.length}`);
    }
    return { type: 'call', name, args };
  }

  const formula = parseSum();
  if (peek() !== END) throw new FormulaError('syntax', `unexpected ${peek().text}`);
  return formula;
}

export function variablesIn(formula: Formula): readonly string[] {
  switch (formula.type) {
    case 'number':
      return [];
    case 'name':
      return CONSTANTS.has(formula.name) ? [] : [formula.name];
    case 'negate':
      return variablesIn(formula.operand);
    case 'binary':
      return [...variablesIn(formula.left), ...variablesIn(formula.right)];
    case 'call':
      return formula.args.flatMap(variablesIn);
  }
}

/**
 * The formula with its numbers, then one line per round of calculation, down to a single number.
 * This is the only evaluator, so a shown solution cannot differ from the graded result.
 */
export function solve(
  formula: Formula,
  values: ReadonlyMap<string, number>,
): readonly [Formula, ...Formula[]] {
  const lines: [Formula, ...Formula[]] = [substitute(formula, values)];
  for (let last = lines[0]; last.type !== 'number'; ) {
    last = calculateRound(last);
    lines.push(last);
  }
  return lines;
}

function substitute(formula: Formula, values: ReadonlyMap<string, number>): Formula {
  if (formula.type !== 'name') return mapOperands(formula, (part) => substitute(part, values));
  const value = CONSTANTS.get(formula.name) ?? values.get(formula.name);
  if (value === undefined) throw new FormulaError('unknown-name', formula.name);
  return number(value, formula.name);
}

function calculateRound(formula: Formula): Formula {
  if (formula.type === 'binary') {
    const { operator, left, right } = formula;
    if (isNumber(left) && isNumber(right)) {
      return calculate(operator, left.value, right.value);
    }
  }
  if (formula.type === 'call' && formula.args.every(isNumber)) {
    const values = formula.args.map(({ value }) => value);
    return number(functionNamed(formula.name).apply(...values), `${formula.name}(${values})`);
  }
  return mapOperands(formula, calculateRound);
}

function calculate(operator: Operator, left: number, right: number): NumberFormula {
  const origin = `${left} ${operator} ${right}`;
  switch (operator) {
    case '+':
      return number(left + right, origin);
    case '-':
      return number(left - right, origin);
    case '*':
      return number(left * right, origin);
    case '/':
      if (right === 0) throw new FormulaError('division-by-zero', origin);
      return number(left / right, origin);
    case '^':
      return number(left ** right, origin);
  }
}

/** Every value passes through here, so `1 / exp(1000)` cannot end as 0. */
function number(value: number, origin: string): NumberFormula {
  if (!Number.isFinite(value)) throw new FormulaError('not-finite', `${origin} gives ${value}`);
  return { type: 'number', value };
}

/** A negated number becomes a number at once, because it is not a step worth its own line. */
function mapOperands(formula: Formula, change: (operand: Formula) => Formula): Formula {
  switch (formula.type) {
    case 'number':
    case 'name':
      return formula;
    case 'negate': {
      const operand = change(formula.operand);
      return isNumber(operand) ? number(-operand.value, 'negation') : { type: 'negate', operand };
    }
    case 'binary':
      return { ...formula, left: change(formula.left), right: change(formula.right) };
    case 'call':
      return { ...formula, args: formula.args.map(change) };
  }
}

function isNumber(formula: Formula): formula is NumberFormula {
  return formula.type === 'number';
}

export interface FormulaFormat {
  number(value: number): string;
  readonly argumentSeparator: string;
}

const MINUS = '−';
const SYMBOLS = { '+': ' + ', '-': ` ${MINUS} `, '*': ' · ', '/': ' / ', '^': '^' } as const;
const BINDING = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 4 } as const;
const SIGN_BINDING = 3;
const VALUE_BINDING = 5;

/** Writes the formula for a reader. Reading the text back gives the same calculation. */
export function formatFormula(formula: Formula, format: FormulaFormat): string {
  return write(formula, format).text;
}

interface Written {
  readonly text: string;
  /** How tightly the text holds together. Looser text needs parentheses inside a tighter one. */
  readonly binding: number;
}

function write(formula: Formula, format: FormulaFormat): Written {
  const inside = (part: Formula, loosest: number, mayStartWithMinus = true): string => {
    const { text, binding } = write(part, format);
    const isClear = binding >= loosest && (mayStartWithMinus || !text.startsWith(MINUS));
    return isClear ? text : `(${text})`;
  };
  switch (formula.type) {
    case 'number': {
      const text = format.number(formula.value === 0 ? 0 : formula.value).replace(/^-/, MINUS);
      return { text, binding: text.startsWith(MINUS) ? SIGN_BINDING : VALUE_BINDING };
    }
    case 'name':
      return { text: formula.name, binding: VALUE_BINDING };
    case 'negate':
      return { text: `${MINUS}${inside(formula.operand, BINDING['^'])}`, binding: SIGN_BINDING };
    case 'binary': {
      const { operator, left, right } = formula;
      const binding = BINDING[operator];
      // Operations of the same strength run from the left; a power needs a plain value as its base.
      const first = inside(left, operator === '^' ? VALUE_BINDING : binding);
      return {
        text: `${first}${SYMBOLS[operator]}${inside(right, binding + 1, false)}`,
        binding,
      };
    }
    case 'call': {
      const args = formula.args.map((arg) => write(arg, format).text);
      return {
        text: `${formula.name}(${args.join(`${format.argumentSeparator} `)})`,
        binding: VALUE_BINDING,
      };
    }
  }
}
