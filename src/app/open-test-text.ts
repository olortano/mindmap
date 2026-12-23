import {
  type OpenAnswer,
  type OpenTest,
  VERDICTS,
  type Verdict,
  verdictOf,
} from '../domain/open-test/open-test';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import type { TestFailure } from './open-test-state';

export const VERDICT_GLYPHS = {
  correct: '✓',
  partial: '▲',
  incorrect: '◆',
} as const satisfies Record<Verdict, string>;

export function verdictText(verdict: Verdict, locale: Locale): string {
  return translate(locale, `openTest.verdict.${verdict}`);
}

const FAILURES = {
  'nothing-to-ask': 'openTest.failure.nothing-to-ask',
  'pasted-key': 'openTest.failure.pasted-key',
  'unusable-reply': 'openTest.failure.unusable-reply',
  unexpected: 'openTest.failure.unexpected',
  offline: 'openTest.failure.offline',
  refused: 'openTest.failure.refused',
  'rejected-request': 'openTest.failure.rejected-request',
  cancelled: 'openTest.failure.cancelled',
  'bad-response': 'intake.failure.bad-response',
  'provider-error': 'intake.failure.provider-error',
  'rate-limited': 'intake.failure.rate-limited',
  timeout: 'intake.failure.timeout',
  keychain: 'tutor.failure.keychain',
  'missing-key': 'tutor.failure.missing-key',
  'no-credit': 'tutor.failure.no-credit',
  'rejected-key': 'tutor.failure.rejected-key',
  'unknown-model': 'tutor.failure.unknown-model',
  unreachable: 'tutor.failure.unreachable',
} satisfies Record<TestFailure, MessageKey>;

export function testFailureText(failure: TestFailure, locale: Locale): string {
  return translate(locale, FAILURES[failure]);
}

/** With the time, because there can be more than one test on a day. */
export function finishedText({ finishedAt }: Pick<OpenTest, 'finishedAt'>, locale: Locale): string {
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short' });
  return format.format(finishedAt);
}

/** "✓ Dobrze: 2 · ▲ Częściowo: 1 · ◆ Do powtórki: 0". */
export function tallyText(answers: readonly OpenAnswer[], locale: Locale): string {
  const verdicts = answers.map(({ grade }) => verdictOf(grade));
  return VERDICTS.map((verdict) => {
    const count = verdicts.filter((given) => given === verdict).length;
    return `${VERDICT_GLYPHS[verdict]} ${verdictText(verdict, locale)}: ${count}`;
  }).join(' · ');
}

/** Of the answers that a model graded. Null when there is none. */
export function meanScore(answers: readonly OpenAnswer[]): number | null {
  const scores = answers.flatMap(({ grade }) => (grade.by === 'model' ? [grade.score] : []));
  if (scores.length === 0) return null;
  return Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length);
}

/** "Pytania: 3 · ✓ Dobrze: 2 · … · średnio 72/100". */
export function resultsText({ answers }: Pick<OpenTest, 'answers'>, locale: Locale): string {
  const score = meanScore(answers);
  return [
    translate(locale, 'openTest.questions', { count: answers.length }),
    tallyText(answers, locale),
    ...(score === null ? [] : [translate(locale, 'openTest.meanScore', { score })]),
  ].join(' · ');
}
