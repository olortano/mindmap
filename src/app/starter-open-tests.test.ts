import { expect, it } from 'vitest';
import { deviceQuestions } from '../domain/open-test/device-questions';
import { passagesOf } from '../domain/open-test/passages';
import type { Locale } from '../domain/tutor/words';
import { starterSubjects } from '../kb/starter-subjects';

/** The topic of descriptive statistics defines the median in the same words. */
const ASKED_ELSEWHERE: Readonly<Record<string, readonly string[]>> = {
  'statistics en': ['median'],
};

it.each(
  starterSubjects().flatMap((subject) =>
    (['pl', 'en'] as const).map((locale): [string, Locale] => [subject.id, locale]),
  ),
)('a test of %s in %s asks about every topic and every term', (id, locale) => {
  const subject = starterSubjects().find((one) => one.id === id);
  if (subject === undefined) throw new Error('expected a subject');
  const passages = passagesOf([{ ...subject, flashcards: [] }], locale);
  const asked = new Set(deviceQuestions(passages, locale).map(({ about }) => about));
  const missed = passages.map(({ about }) => about).filter((about) => !asked.has(about));
  expect(missed).toEqual(ASKED_ELSEWHERE[`${id} ${locale}`] ?? []);
});
