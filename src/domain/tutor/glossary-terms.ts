import type { GlossaryTerm } from '../knowledge/subject';
import { areSameWords, type Locale, type Word, wordsOf } from './words';

/** `text.slice(start, end)` is what the student sees as a link to the term. */
export interface TermMatch {
  readonly termId: string;
  readonly start: number;
  readonly end: number;
}

const GAP_IN_TERM = /^[\s\-\u2010\u2011]*$/;

/** Finds every mention of a term in any inflected form. Where two overlap, the longer one wins. */
export function findTerms(
  text: string,
  glossary: readonly GlossaryTerm[],
  locale: Locale,
): readonly TermMatch[] {
  const words = wordsOf(text, locale);
  const terms = glossary
    .map(({ id, term }) => ({ id, words: wordsOf(term[locale], locale) }))
    .filter((term) => term.words.length > 0)
    .sort((a, b) => b.words.length - a.words.length);
  const isTaken = words.map(() => false);
  const matches: TermMatch[] = [];
  for (const { id, words: termWords } of terms) {
    for (let first = 0; first + termWords.length <= words.length; first += 1) {
      const last = first + termWords.length;
      const found = words.slice(first, last);
      const [start, end] = [found[0]?.start ?? 0, found.at(-1)?.end ?? 0];
      if (isTaken.slice(first, last).includes(true)) continue;
      if (!areSameWords(found, termWords, locale) || !isUnbroken(text, found)) continue;
      isTaken.fill(true, first, last);
      matches.push({ termId: id, start, end });
    }
  }
  return matches.sort((a, b) => a.start - b.start);
}

function isUnbroken(text: string, words: readonly Word[]): boolean {
  return words.every((word, index) => {
    const next = words[index + 1];
    return next === undefined || GAP_IN_TERM.test(text.slice(word.end, next.start));
  });
}
