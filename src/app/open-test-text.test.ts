import { describe, expect, it } from 'vitest';
import { VERDICTS } from '../domain/open-test/open-test';
import { LOCALES } from '../i18n/translate';
import { sampleAnswer, sampleOpenTest } from '../testing/sample-open-tests';
import type { TestFailure } from './open-test-state';
import {
  aboutText,
  finishedText,
  meanScore,
  resultsText,
  testFailureText,
  verdictText,
} from './open-test-text';

const model = (score: number) =>
  sampleAnswer({ grade: { by: 'model', score, right: [], missing: [] } });
const self = sampleAnswer({ grade: { by: 'self', verdict: 'correct' } });

it('counts the verdicts in words, with the mean score of what a model graded', () => {
  expect(resultsText({ answers: [model(91), model(50), self] }, 'pl')).toBe(
    'Pytania: 3 · ✓ Dobrze: 2 · ▲ Częściowo: 1 · ◆ Do powtórki: 0 · średnio 71/100',
  );
  expect(resultsText({ answers: [self] }, 'en')).toBe(
    'Questions: 1 · ✓ Good: 1 · ▲ Partly: 0 · ◆ To review: 0',
  );
  expect(meanScore([self])).toBeNull();
});

it('names each place that a test asked about once, and only counts them after the fifth', () => {
  const about = (name: string) => {
    const answer = sampleAnswer({});
    return { ...answer, question: { ...answer.question, about: name } };
  };
  expect(aboutText({ answers: [about('Popyt'), about('Podaż'), about('Popyt')] })).toBe(
    'Popyt · Podaż',
  );
  const places = (...names: readonly string[]) => aboutText({ answers: names.map(about) });
  expect(places('A', 'B', 'C', 'D', 'E')).toBe('A · B · C · D · E');
  expect(places('A', 'B', 'A', 'C', 'D', 'E', 'F', 'G')).toBe('A · B · C · D · E · +2');
});

it('tells apart two tests of one day', () => {
  const at = (hour: number) =>
    finishedText(
      sampleOpenTest(1, { finishedAt: new Date(2026, 11, 23, hour, 5).getTime() }),
      'pl',
    );
  expect(at(9)).toMatch(/23 grudnia 2026.*9:05/);
  expect(at(9)).not.toBe(at(10));
});

const FAILURES: readonly TestFailure[] = [
  'nothing-to-ask',
  'pasted-key',
  'unusable-reply',
  'unexpected',
  'offline',
  'refused',
  'rejected-request',
  'cancelled',
  'bad-response',
  'provider-error',
  'rate-limited',
  'timeout',
  'keychain',
  'missing-key',
  'no-credit',
  'rejected-key',
  'unknown-model',
  'unreachable',
];

describe.each(LOCALES)('in %s', (locale) => {
  it('has its own text for each failure and verdict, and none about notes', () => {
    const texts = [
      ...FAILURES.map((failure) => testFailureText(failure, locale)),
      ...VERDICTS.map((verdict) => verdictText(verdict, locale)),
    ];
    expect(new Set(texts).size).toBe(texts.length);
    expect(texts.join()).not.toMatch(/\{\{|notatk|notes/i);
  });
});
