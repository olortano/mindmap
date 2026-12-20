import { acceptedRange, FLOAT_NOISE, type Task } from './task';

export interface Answer {
  readonly value: number;
  /** Empty when the student typed only a number. */
  readonly unit: string;
}

export type Outcome = 'correct' | 'wrong-value' | 'wrong-unit';

/** Either plain digits or groups of three with spaces between them. */
const WHOLE = String.raw`\d{1,3}(?:\s\d{3})+|\d+`;
/** Starts with a letter, a sign such as `%`, or `1/`. A number after a space is not a unit. */
const UNIT = String.raw`(?:1\s*\/\s*)?[\p{L}%‰°€$£](?:(?!\s\d)[^=])*`;
const ANSWER = new RegExp(
  String.raw`^\s*(?:\p{L}[\p{L}\p{N}_]*\s*=\s*)?` +
    String.raw`(?<sign>[-−+]?)\s*(?<whole>${WHOLE})(?:(?<mark>[.,])(?<decimals>\d+))?` +
    String.raw`(?:[eE](?<exponent>[-−+]?\d+))?\s*(?<unit>${UNIT})?$`,
  'u',
);

/**
 * Reads what a student typed, such as `19,29`, `Ed = -0.50` or `1 234,5 PLN`. Null means that the text
 * is not clearly one number, so the student should fix it and no attempt is counted.
 */
export function parseAnswer(
  text: string,
  { commaGroupsThousands }: { readonly commaGroupsThousands: boolean },
): Answer | null {
  const parts = ANSWER.exec(text)?.groups;
  if (parts === undefined) return null;
  const { sign = '', whole = '', mark, decimals = '0', exponent = '0', unit = '' } = parts;
  // 1,234 is a thousand to one reader and a bit over one to another.
  if (commaGroupsThousands && mark === ',' && decimals.length === 3) return null;
  const digits = `${whole.replace(/\s/g, '')}.${decimals}e${exponent.replace('−', '-')}`;
  const size = Number(digits);
  if (!Number.isFinite(size)) return null;
  const isNegative = sign !== '' && sign !== '+' && size !== 0;
  return { value: isNegative ? -size : size, unit: unit.trim() };
}

/** A missing unit is fine, because the prompt names the one to use. */
export function gradeAnswer(task: Task, { value, unit }: Answer): Outcome {
  const expected = normalizeUnit(task.exercise.answer.unit);
  const typed = normalizeUnit(unit);
  // Unit `1` is a plain number, which can also be written in percent.
  if (expected === '1' && typed === '%') {
    return isAccepted(task, value / 100) ? 'correct' : 'wrong-value';
  }
  if (!isAccepted(task, value)) return 'wrong-value';
  return typed === '' || typed === expected ? 'correct' : 'wrong-unit';
}

function isAccepted(task: Task, value: number): boolean {
  const { from, to } = acceptedRange(task);
  const slack = FLOAT_NOISE * Math.max(Math.abs(from), Math.abs(to));
  return value >= from - slack && value <= to + slack;
}

/** One spelling for `zł/kg²`, `pln / kg^2` and `PLN/kg2.`. Elsewhere case matters: `g` is not `G`. */
function normalizeUnit(unit: string): string {
  return unit
    .normalize('NFKC')
    .replace(/[\s^]/g, '')
    .replace(/\.$/, '')
    .replace(/(?<!\p{L})(?:zł|pln)(?!\p{L})/giu, 'PLN');
}
