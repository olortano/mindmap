import { expect, it } from 'vitest';
import { studySubject } from '../../testing/sample-study-set';
import { deviceQuestions } from './device-questions';
import { type Passage, passagesOf } from './passages';

const passage = (change: Partial<Passage> = {}): Passage => ({
  about: 'Popyt',
  kind: 'topic',
  text: 'Popyt maleje, gdy cena rośnie.',
  terms: ['cena'],
  question: null,
  ...change,
});
const only = (change: Partial<Passage>) => deviceQuestions([passage(change)], 1, 'pl')[0];

it.each([
  [
    'pl',
    'Wyjaśnij własnymi słowami temat „Motion (pl)”. Co jest w nim najważniejsze?',
    'Co oznacza pojęcie „speed (pl)”? Wyjaśnij własnymi słowami.',
  ],
  [
    'en',
    'Explain the topic “Motion” in your own words. What matters most in it?',
    'What does the term “speed” mean? Explain it in your own words.',
  ],
] as const)('asks about a topic and a term in %s', (locale, topic, term) => {
  const questions = deviceQuestions(passagesOf([studySubject()], locale), 5, locale);
  expect(questions.map(({ text }) => text)).toEqual([topic, term]);
});

it('asks the question of a flashcard as it is and keeps what the passage says', () => {
  expect(only({ question: 'Co robi popyt?' })).toEqual({
    about: 'Popyt',
    text: 'Co robi popyt?',
    reference: 'Popyt maleje, gdy cena rośnie.',
    terms: ['cena'],
  });
});

it('makes as many questions as asked for, or as the passages allow', () => {
  const passages = ['A', 'B', 'C'].map((about) => passage({ about }));
  expect(deviceQuestions(passages, 2, 'pl').map(({ about }) => about)).toEqual(['A', 'B']);
  expect(deviceQuestions(passages, 10, 'pl')).toHaveLength(3);
  expect(deviceQuestions([], 3, 'pl')).toEqual([]);
});

it('cuts a long reference after a sentence, or after a word with a mark', () => {
  const sentence = 'Popyt maleje, gdy cena rośnie. ';
  const cut = only({ text: sentence.repeat(60) })?.reference ?? '';
  expect(cut.length).toBeGreaterThan(1100);
  expect(cut.length).toBeLessThanOrEqual(1200);
  expect(cut.endsWith('rośnie.')).toBe(true);
  expect(only({ text: 'słowo '.repeat(400) })?.reference).toMatch(/ słowo…$/);
});
