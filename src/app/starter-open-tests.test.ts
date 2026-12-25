import { expect, it } from 'vitest';
import { passagesOf } from '../domain/open-test/passages';
import { saysSomething } from '../domain/open-test/says-something';
import { LOCALES } from '../i18n/translate';
import { starterSubjects } from '../kb/starter-subjects';

it.each(
  starterSubjects().flatMap((subject) =>
    LOCALES.map((locale) => [subject.id, locale, subject] as const),
  ),
)('a model gets every topic and term of %s in %s to ask about', (_, locale, subject) => {
  const passages = passagesOf([{ ...subject, flashcards: [] }], locale);
  const offered = passages.filter(saysSomething);
  const named = [
    ...subject.topics.map(({ title }) => title[locale]),
    ...subject.glossary.map(({ term }) => term[locale]),
  ];
  expect(new Set(offered.map(({ about }) => about))).toEqual(new Set(named));
});
