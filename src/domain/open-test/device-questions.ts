import type { Locale } from '../tutor/words';
import { MAX_QUESTIONS, type OpenQuestion } from './open-test';
import type { Passage } from './passages';
import { referenceOf } from './reference';

const WORDINGS: Readonly<
  Record<Locale, Readonly<Record<Passage['kind'], (about: string) => string>>>
> = {
  pl: {
    topic: (about) => `Wyjaśnij własnymi słowami temat „${about}”. Co jest w nim najważniejsze?`,
    term: (about) => `Co oznacza pojęcie „${about}”? Wyjaśnij własnymi słowami.`,
  },
  en: {
    topic: (about) => `Explain the topic “${about}” in your own words. What matters most in it?`,
    term: (about) => `What does the term “${about}” mean? Explain it in your own words.`,
  },
};

/** One for each passage, up to the most that a test holds. */
export function deviceQuestions(
  passages: readonly Passage[],
  locale: Locale,
): readonly OpenQuestion[] {
  return passages.slice(0, MAX_QUESTIONS).map(({ about, kind, text, terms, question }) => ({
    about,
    text: question ?? WORDINGS[locale][kind](about),
    reference: referenceOf(text),
    terms,
  }));
}
