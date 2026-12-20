import type { Outcome } from '../domain/exercises/answer';
import { type Formula, formatFormula } from '../domain/exercises/formula';
import {
  acceptedRange,
  fillIn,
  type Hint,
  SIGNIFICANT_DIGITS,
  solutionLines,
  type Task,
} from '../domain/exercises/task';
import { dueAt } from '../domain/fsrs/fsrs-state';
import type { CardProgress } from '../domain/progress/card-progress';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { formatWhen } from './when';

export const VERDICTS = {
  correct: { glyph: '✓', text: 'exercise.correct' },
  'wrong-value': { glyph: '⚠', text: 'exercise.wrongValue' },
  'wrong-unit': { glyph: '⚠', text: 'exercise.wrongUnit' },
} satisfies Record<Outcome, { glyph: string; text: MessageKey }>;

export function verdictText(outcome: Outcome, isSolutionShown: boolean, locale: Locale): string {
  const isCompared = isSolutionShown && outcome === 'wrong-value';
  return translate(locale, isCompared ? 'exercise.compare' : VERDICTS[outcome].text);
}

export function formatNumber(locale: Locale, value: number): string {
  const format = new Intl.NumberFormat(locale, {
    maximumSignificantDigits: SIGNIFICANT_DIGITS,
    useGrouping: false,
  });
  return format.format(value).replace('-', '−');
}

/** Unit `1` is how the knowledge base writes a plain number. */
export function unitText(unit: string): string {
  return unit === '1' ? '' : unit;
}

function withUnit(text: string, unit: string): string {
  return `${text} ${unitText(unit)}`.trimEnd();
}

export function promptText({ exercise, values }: Task, locale: Locale): string {
  return fillIn(exercise.prompt[locale], values, (value) => formatNumber(locale, value));
}

function formulaText(formula: Formula, locale: Locale): string {
  return formatFormula(formula, {
    number: (value) => formatNumber(locale, value),
    // A comma would look like the decimal comma of Polish numbers.
    separator: locale === 'pl' ? ';' : ',',
  });
}

export interface HintText {
  readonly text: string;
  readonly formulas: readonly string[];
}

export function hintText(hint: Hint, task: Task, locale: Locale): HintText {
  switch (hint.kind) {
    case 'idea':
      return { text: hint.summary[locale], formulas: [] };
    case 'formula':
      return {
        text: translate(locale, 'exercise.hintFormula'),
        formulas: [formulaText(task.formula, locale), valuesText(task, locale)],
      };
    case 'substitution':
      return {
        text: translate(locale, 'exercise.hintSubstitution'),
        formulas: task.steps.slice(0, 1).map((step) => formulaText(step, locale)),
      };
  }
}

/** What each letter of the formula stands for, because the prompt shows only numbers. */
function valuesText({ exercise, values }: Task, locale: Locale): string {
  return exercise.parameters
    .map(({ name, unit }) => {
      const value = formatNumber(locale, values.get(name) ?? Number.NaN);
      return `${name} = ${withUnit(value, unit)}`;
    })
    .join('; ');
}

export function solutionTexts(task: Task, locale: Locale): readonly string[] {
  const lines = solutionLines(task);
  return lines.map(({ formula, isRounded }, index) => {
    const isLast = index === lines.length - 1;
    const text = formulaText(formula, locale);
    const sign = isRounded ? '≈ ' : index === 0 ? '' : '= ';
    return translate(locale, 'exercise.step', {
      step: index + 1,
      line: `${sign}${isLast ? withUnit(text, task.exercise.answer.unit) : text}`,
    });
  });
}

export function acceptedText(task: Task, locale: Locale): string {
  const { from, to } = acceptedRange(task);
  return translate(locale, 'exercise.accepted', {
    from: formatNumber(locale, from),
    to: withUnit(formatNumber(locale, to), task.exercise.answer.unit),
  });
}

export function masteryText({ mastery }: CardProgress, locale: Locale): string {
  return translate(locale, 'exercise.mastery', { percent: Math.round(mastery * 100) });
}

export function queuedText({ fsrs }: CardProgress, locale: Locale, now: number): string {
  const due = dueAt(fsrs);
  return due <= now
    ? translate(locale, 'exercise.queuedNow')
    : translate(locale, 'exercise.queued', { when: formatWhen(locale, due, now) });
}
