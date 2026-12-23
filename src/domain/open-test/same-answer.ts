import { fold } from '../knowledge/fold';

export type Stems = ReadonlySet<string>;

/** The start of each longer word, and each number. A remark in brackets may differ. */
export const stemsOf = (text: string): Stems =>
  new Set(
    (fold(text.replace(/\([^()]*\)/g, ' ')).match(/\p{L}{4,}|\d+/gu) ?? []).map((word) =>
      word.slice(0, 6),
    ),
  );

const MIN_STEMS = 5;
/** A summary says the same as the lecture, in nearly the same words. */
const SAME_SHARE = 0.7;

/** One sentence can hold many numbers, and only the missing one is the answer. */
export const stemsWithNumber = (quote: string, missing: string): Stems =>
  new Set([...[...stemsOf(quote)].filter((stem) => !/\d/.test(stem)), `${NUMBER_MARK}${missing}`]);
const NUMBER_MARK = '#';

export function isSameAnswer(one: Stems, other: Stems): boolean {
  // "Do 2020 r. 5%" and "do 2021 r. 7%" are two facts in the same words.
  if (numbersOf(one) !== numbersOf(other)) return false;
  const smaller = Math.min(one.size, other.size);
  if (smaller < MIN_STEMS) return false;
  return [...one].filter((stem) => other.has(stem)).length >= smaller * SAME_SHARE;
}

const numbersOf = (stems: Stems) =>
  [...stems]
    .filter((stem) => /\d/.test(stem))
    .toSorted()
    .join();
