import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../testing/seeded-random';
import { type Formula, FormulaError, formatFormula, parseFormula, solve } from './formula';

const plain = { number: String, argumentSeparator: ',' };
const valuesOf = (values: Record<string, number>) => new Map(Object.entries(values));

function linesOf(source: string, values: Record<string, number> = {}): string[] {
  return solve(parseFormula(source), valuesOf(values)).map((line) => formatFormula(line, plain));
}

function resultOf(formula: Formula, values: Record<string, number> = {}): number {
  const last = solve(formula, valuesOf(values)).at(-1);
  if (last?.type !== 'number') throw new Error('expected a number');
  return last.value;
}

const calculate = (source: string, values?: Record<string, number>) =>
  resultOf(parseFormula(source), values);

function codeOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof FormulaError) return error.code;
    throw error;
  }
  return 'no error';
}

describe('calculating', () => {
  it.each([
    ['2 + 3 * 4', 14],
    ['(2 + 3) * 4', 20],
    ['10 - 4 - 3', 3],
    ['24 / 4 / 2', 3],
    ['2 ^ 3 ^ 2', 512],
    ['-2 ^ 2', -4],
    ['(-2) ^ 2', 4],
    ['2 ^ -1', 0.5],
    ['--3', 3],
    ['2 * -3', -6],
    ['1.5e2 + 1E-1', 150.1],
    ['  7  ', 7],
    ['sqrt(16)', 4],
    ['abs(-3)', 3],
    ['exp(0)', 1],
    ['ln(e)', 1],
    ['log10(1000)', 3],
    ['log2(8)', 3],
    ['cos(0)', 1],
    ['acos(1)', 0],
    ['sin(0) + tan(0) + asin(0) + atan(0)', 0],
    ['floor(2.7)', 2],
    ['ceil(2.1)', 3],
    ['round(2.5)', 3],
    ['atan2(0, 1)', 0],
    ['min(2, 3)', 2],
    ['max(2, 3)', 3],
  ])('%s is %d', (source, expected) => {
    expect(calculate(source)).toBeCloseTo(expected, 12);
  });

  it('uses the given numbers, and keeps pi and e for the constants', () => {
    expect(calculate('a * (b - a)', { a: 2, b: 5 })).toBe(6);
    expect(calculate('2 * pi', { pi: 1 })).toBeCloseTo(6.283185307, 9);
  });
});

describe('rejecting a formula', () => {
  it.each([
    '',
    '   ',
    '1 +',
    '* 2',
    '(1 + 2',
    '1 + 2)',
    '1 2',
    '2a',
    'a.b',
    'a[0]',
    'a = 1',
    'sqrt()',
    'sqrt(4',
    '1; 2',
    '"a"',
    '`a`',
    'a ? 1 : 2',
    '() => 1',
    '+1',
    '1,5',
    '.5',
  ])('refuses the text %j', (source) => {
    expect(codeOf(() => parseFormula(source))).toBe('syntax');
  });

  it.each(['eval', 'constructor', '__proto__x', 'toString', 'alert', 'Function', 'SQRT'])(
    'has no function called %s',
    (name) => {
      const expected = name.startsWith('_') ? 'syntax' : 'unknown-function';
      expect(codeOf(() => parseFormula(`${name}(1)`))).toBe(expected);
    },
  );

  it.each(['constructor', 'toString', 'hasOwnProperty', 'sqrt', 'x'])(
    'has no value called %s',
    (name) => {
      expect(codeOf(() => solve(parseFormula(name), new Map()))).toBe('unknown-name');
    },
  );

  it.each(['sqrt(1, 2)', 'min(1)', 'max(1, 2, 3)'])('counts the arguments of %s', (source) => {
    expect(codeOf(() => parseFormula(source))).toBe('wrong-arity');
  });

  it.each([
    ['1 / 0', 'division-by-zero'],
    ['1 / (2 - 2)', 'division-by-zero'],
    ['0 / 0', 'division-by-zero'],
    ['1 / (1 / 0)', 'division-by-zero'],
    ['1 / -(1 - 1)', 'division-by-zero'],
    ['ln(0)', 'not-finite'],
    ['sqrt(-1)', 'not-finite'],
    ['asin(2)', 'not-finite'],
    ['10 ^ 400', 'not-finite'],
    ['1 / 10 ^ 400', 'not-finite'],
    ['0 ^ -1', 'not-finite'],
    ['min(1, exp(1000))', 'not-finite'],
  ])('refuses %s', (source, code) => {
    expect(codeOf(() => calculate(source))).toBe(code);
  });

  it('refuses a number that is too large, written or given', () => {
    expect(codeOf(() => parseFormula('1e999'))).toBe('not-finite');
    expect(codeOf(() => calculate('a', { a: Number.NaN }))).toBe('not-finite');
  });
});

describe('the steps of a solution', () => {
  it('starts with the numbers and calculates everything that is ready in each round', () => {
    expect(linesOf('(a + c) / (b + d)', { a: 120, b: 3, c: 15, d: 2 })).toEqual([
      '(120 + 15) / (3 + 2)',
      '135 / 5',
      '27',
    ]);
    expect(linesOf('(p - c)^2 / (4 * d) - f', { p: 50, c: 10, d: 2, f: 20 })).toEqual([
      '(50 − 10)^2 / (4 · 2) − 20',
      '40^2 / 8 − 20',
      '1600 / 8 − 20',
      '200 − 20',
      '180',
    ]);
  });

  it('gives a negated number no line of its own', () => {
    expect(linesOf('-(a + b) * 2', { a: 1, b: 2 })).toEqual(['−(1 + 2) · 2', '−3 · 2', '−6']);
    expect(linesOf('-a', { a: 4 })).toEqual(['−4']);
  });

  it('has one line when there is nothing to calculate', () => {
    expect(linesOf('a', { a: 5 })).toEqual(['5']);
  });
});

describe('formatFormula', () => {
  it.each([
    ['a+b*c', 'a + b · c'],
    ['(a+b)*c', '(a + b) · c'],
    ['a-(b-c)', 'a − (b − c)'],
    ['a-b-c', 'a − b − c'],
    ['a/(b*c)', 'a / (b · c)'],
    ['a/b*c', 'a / b · c'],
    ['(a/b)/(c/d)', 'a / b / (c / d)'],
    ['-a^2', '−a^2'],
    ['(-a)^2', '(−a)^2'],
    ['-(a*b)', '−(a · b)'],
    ['a*-b', 'a · (−b)'],
    ['a+-b*c', 'a + (−b · c)'],
    ['2^3^2', '2^(3^2)'],
    ['(2^3)^2', '(2^3)^2'],
    ['2^-x', '2^(−x)'],
    ['min(a+b,c)', 'min(a + b, c)'],
  ])('writes %s as %s', (source, expected) => {
    expect(formatFormula(parseFormula(source), plain)).toBe(expected);
  });

  it('puts negative numbers where a sign could be misread in parentheses', () => {
    expect(linesOf('a - b', { a: -1, b: -2 })[0]).toBe('−1 − (−2)');
    expect(linesOf('a ^ 2', { a: -3 })[0]).toBe('(−3)^2');
    expect(linesOf('max(a, 2)', { a: -3 })[0]).toBe('max(−3, 2)');
  });

  it('never shows a negative zero', () => {
    expect(linesOf('0 * a', { a: -1 }).at(-1)).toBe('0');
    expect(linesOf('-a', { a: 0 })).toEqual(['0']);
  });

  it('uses the number format and the separator of the language', () => {
    const polish = {
      number: (value: number) => String(value).replace('.', ','),
      argumentSeparator: ';',
    };
    expect(formatFormula(parseFormula('min(1.5, 2)'), polish)).toBe('min(1,5; 2)');
  });

  it('writes text that reads back as the same calculation', () => {
    const random = seededRandom(3);
    const pick = <T>(items: readonly [T, ...T[]]): T =>
      items[Math.floor(random() * items.length)] ?? items[0];
    const build = (depth: number): Formula => {
      const kind = depth === 0 ? 'number' : pick(['number', 'negate', 'binary', 'binary', 'call']);
      if (kind === 'number') return { type: 'number', value: Math.floor(random() * 5) - 2 };
      if (kind === 'negate') return { type: 'negate', operand: build(depth - 1) };
      const [left, right] = [build(depth - 1), build(depth - 1)];
      if (kind === 'call') return { type: 'call', name: pick(['min', 'max']), args: [left, right] };
      return { type: 'binary', operator: pick(['+', '-', '*', '/', '^']), left, right };
    };
    let compared = 0;
    for (let round = 0; round < 2000; round += 1) {
      const formula = build(4);
      const text = formatFormula(formula, plain).replaceAll('·', '*').replaceAll('−', '-');
      const again = parseFormula(text);
      const code = codeOf(() => resultOf(formula));
      expect(codeOf(() => resultOf(again))).toBe(code);
      if (code !== 'no error') continue;
      expect(resultOf(again)).toBeCloseTo(resultOf(formula), 9);
      compared += 1;
    }
    expect(compared).toBeGreaterThan(500);
  });
});
