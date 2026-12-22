import type { JsonString } from '../kb-contrib/json';

/** A run this long is no longer a term or a name of a law. */
const COPIED_WORDS = 15;

/** Finds every run of 15 or more words that a text has in the same order as one of the sources. */
export function copiedPassages(
  sources: readonly string[],
  texts: readonly JsonString[],
): readonly JsonString[] {
  const sourceRuns = new Set(sources.flatMap((source) => runsOf(wordsOf(source))));
  return texts.flatMap(({ path, text }) => {
    const words = wordsOf(text);
    const passages: JsonString[] = [];
    let start = -1;
    [...runsOf(words), null].forEach((run, index) => {
      const isCopied = run !== null && sourceRuns.has(run);
      if (isCopied && start === -1) start = index;
      if (isCopied || start === -1) return;
      const end = index - 1 + COPIED_WORDS;
      passages.push({ path, text: words.slice(start, end).join(' ') });
      start = -1;
    });
    return passages;
  });
}

function wordsOf(text: string): readonly string[] {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

function runsOf(words: readonly string[]): readonly string[] {
  return words
    .slice(COPIED_WORDS - 1)
    .map((_, start) => words.slice(start, start + COPIED_WORDS).join(' '));
}
