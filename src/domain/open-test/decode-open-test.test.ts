import { expect, it } from 'vitest';
import { sampleAnswer, sampleOpenTest, sampleQuestion } from '../../testing/sample-open-tests';
import { decode } from '../decoding/decoder';
import { openTest } from './decode-open-test';
import { verdictOf } from './open-test';

const API_KEY = `sk-proj-${'Ab1'.repeat(12)}`;
const model = { by: 'model', score: 72, right: [], missing: [] };

const problemsWith = (change: object) => {
  const result = decode(openTest, { ...sampleOpenTest(), ...change });
  return result.ok ? [] : result.problems.map(({ path, code }) => `${path} ${code}`);
};
const withAnswer = (change: object) => ({ answers: [{ ...sampleAnswer(), ...change }] });

it('reads a finished test', () => {
  expect(decode(openTest, sampleOpenTest())).toEqual({ ok: true, value: sampleOpenTest() });
});

it('takes API keys out of every text', () => {
  const question = sampleQuestion({ terms: [API_KEY] });
  const result = decode(openTest, sampleOpenTest(1, withAnswer({ question, text: API_KEY })));
  expect(JSON.stringify(result)).not.toContain('Ab1');
  expect(result).toMatchObject({
    ok: true,
    value: { answers: [{ question: { terms: ['[REDACTED]'] }, text: '[REDACTED]' }] },
  });
});

it.each<[string, object, string]>([
  ['an id that is no UUID', { id: 'test-1' }, 'id bad-format'],
  ['a subject that is no id', { subjectId: 'Moja fizyka' }, 'subjectId bad-format'],
  ['a subject that is a key', { subjectId: `sk-${'a1'.repeat(10)}` }, 'subjectId bad-format'],
  ['another language', { locale: 'de' }, 'locale out-of-range'],
  ['another author', { madeBy: 'friend' }, 'madeBy out-of-range'],
  ['a start before 1970', { startedAt: -1 }, 'startedAt out-of-range'],
  ['an end before the start', { finishedAt: 99 }, 'finishedAt out-of-range'],
  ['an end after the year 9999', { finishedAt: 1e16 }, 'finishedAt out-of-range'],
  ['no answer', { answers: [] }, 'answers out-of-range'],
  [
    'a question about nothing',
    withAnswer({ question: sampleQuestion({ about: ' ' }) }),
    'answers[0].question.about bad-format',
  ],
  [
    'a blank question',
    withAnswer({ question: sampleQuestion({ text: '\n' }) }),
    'answers[0].question.text bad-format',
  ],
  [
    'a blank reference',
    withAnswer({ question: sampleQuestion({ reference: '' }) }),
    'answers[0].question.reference bad-format',
  ],
  [
    'terms that are no list',
    withAnswer({ question: { ...sampleQuestion(), terms: 'droga' } }),
    'answers[0].question.terms wrong-type',
  ],
  ['no grade', withAnswer({ grade: null }), 'answers[0].grade wrong-type'],
  ['a grade of nobody', withAnswer({ grade: { by: 'x' } }), 'answers[0].grade.by out-of-range'],
  [
    'a score over 100',
    withAnswer({ grade: { ...model, score: 101 } }),
    'answers[0].grade.score out-of-range',
  ],
  [
    'a part of a point',
    withAnswer({ grade: { ...model, score: 0.5 } }),
    'answers[0].grade.score wrong-type',
  ],
  [
    'a score and a verdict',
    withAnswer({ grade: { ...model, verdict: 'correct' } }),
    'answers[0].grade.verdict unknown-field',
  ],
  [
    'another verdict',
    withAnswer({ grade: { by: 'self', verdict: 'perfect' } }),
    'answers[0].grade.verdict out-of-range',
  ],
  [
    'a model grade of an empty answer',
    withAnswer({ text: ' ', grade: model }),
    'answers[0].text missing',
  ],
])('refuses %s', (_name, change, problem) => {
  expect(problemsWith(change)).toContain(problem);
});

it.each([
  [100, 'correct'],
  [80, 'correct'],
  [79, 'partial'],
  [40, 'partial'],
  [39, 'incorrect'],
  [0, 'incorrect'],
])('a score of %i means %s', (score, verdict) => {
  expect(verdictOf({ by: 'model', score, right: [], missing: [] })).toBe(verdict);
});

it('takes the verdict of the student as it is', () => {
  expect(verdictOf({ by: 'self', verdict: 'partial' })).toBe('partial');
});
