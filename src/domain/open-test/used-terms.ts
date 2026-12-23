import { isSameWord, type Locale, wordsOf } from '../tutor/words';

export interface UsedTerm {
  readonly term: string;
  readonly isUsed: boolean;
}

/** A term is used when all its words are in the answer, in any form and any order. */
export function usedTerms(
  terms: readonly string[],
  answer: string,
  locale: Locale,
): readonly UsedTerm[] {
  const given = wordsOf(answer, locale);
  return terms.map((term) => {
    const words = wordsOf(term, locale);
    const isUsed =
      words.length > 0 && words.every((word) => given.some((one) => isSameWord(word, one, locale)));
    return { term, isUsed };
  });
}
