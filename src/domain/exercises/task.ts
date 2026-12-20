import type { Exercise, ExerciseParameter, LocalizedText, Topic } from '../knowledge/subject';
import { type Formula, FormulaError, parseFormula, solve } from './formula';
import { seededRandom } from './seeded-random';

/** One exercise with concrete numbers. The same variant always has the same numbers. */
export interface Task {
  readonly exercise: Exercise;
  /** Counts from 1. */
  readonly variant: number;
  readonly values: ReadonlyMap<string, number>;
  readonly formula: Formula;
  /** What `solve` returns: the formula with numbers first, the result last. */
  readonly steps: readonly Formula[];
  readonly result: number;
}

/** Null when the formula has no result for these numbers, which only imported subjects can cause. */
export function drawTask(exercise: Exercise, variant: number): Task | null {
  const random = seededRandom(hash(`${exercise.id}#${variant}`));
  const values = new Map(
    exercise.parameters.map((parameter) => [parameter.name, drawValue(parameter, random)]),
  );
  try {
    const formula = parseFormula(exercise.answer.formula);
    const steps = solve(formula, values);
    const last = steps.at(-1);
    if (last?.type !== 'number') return null;
    return { exercise, variant, values, formula, steps, result: last.value };
  } catch (error) {
    if (error instanceof FormulaError) return null;
    throw error;
  }
}

/** FNV-1a. */
function hash(text: string): number {
  let state = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    state = Math.imul(state ^ text.charCodeAt(index), 0x01000193);
  }
  return state;
}

function drawValue({ min, max, step }: ExerciseParameter, random: () => number): number {
  const steps = Math.round((max - min) / step);
  const index = Math.floor(random() * (steps + 1));
  // Rounds to the decimals of the bounds, so 3 steps of 0.1 give 0.3 and not 0.30000000000000004.
  const decimals = Math.min(100, Math.max(decimalPlaces(min), decimalPlaces(step)));
  return Math.min(max, Number((min + index * step).toFixed(decimals)));
}

function decimalPlaces(value: number): number {
  const [mantissa = '', exponent = '0'] = String(value).split('e');
  const fraction = mantissa.split('.')[1] ?? '';
  return Math.max(0, fraction.length - Number(exponent));
}

/** Puts the numbers into a text that names them as `{{name}}`. */
export function fillIn(
  prompt: string,
  values: ReadonlyMap<string, number>,
  formatNumber: (value: number) => string,
): string {
  return prompt.replace(/\{\{(\w+)\}\}/g, (placeholder, name: string) => {
    const value = values.get(name);
    return value === undefined ? placeholder : formatNumber(value);
  });
}

/** From the general idea to the last thing before calculating. */
export type Hint =
  | { readonly kind: 'idea'; readonly summary: LocalizedText }
  | { readonly kind: 'formula' }
  | { readonly kind: 'substitution' };

export function hintsOf(topic: Topic | null): readonly Hint[] {
  const idea: Hint[] = topic === null ? [] : [{ kind: 'idea', summary: topic.summary }];
  return [...idea, { kind: 'formula' }, { kind: 'substitution' }];
}

/** How many digits the app shows of a number. */
export const SIGNIFICANT_DIGITS = 6;

export interface SolutionLine {
  readonly formula: Formula;
  /** Whether a shown number differs from the one that is calculated with. */
  readonly isRounded: boolean;
}

export function solutionLines({ steps }: Task): readonly SolutionLine[] {
  return steps.map((formula) => ({ formula, isRounded: numbersIn(formula).some(isRounded) }));
}

function numbersIn(formula: Formula): readonly number[] {
  switch (formula.type) {
    case 'number':
      return [formula.value];
    case 'name':
      return [];
    case 'negate':
      return numbersIn(formula.operand);
    case 'binary':
      return [...numbersIn(formula.left), ...numbersIn(formula.right)];
    case 'call':
      return formula.args.flatMap(numbersIn);
  }
}

/** Differences this small, relative to the number, come from binary fractions and not from rounding. */
export const FLOAT_NOISE = 1e-9;

function isRounded(value: number): boolean {
  const shown = Number(value.toPrecision(SIGNIFICANT_DIGITS));
  return Math.abs(shown - value) > FLOAT_NOISE * Math.abs(value);
}

/** Both ends count as correct. */
export function acceptedRange({ exercise, result }: Task): {
  readonly from: number;
  readonly to: number;
} {
  const { type, value } = exercise.answer.tolerance;
  const margin = type === 'relative' ? Math.abs(result) * value : value;
  return { from: result - margin, to: result + margin };
}
