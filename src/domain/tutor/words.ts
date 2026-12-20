import { fold } from '../knowledge/fold';

export type Locale = 'pl' | 'en';

/** A word or a mathematical sign. `start` and `end` are positions in the original text. */
export interface Word {
  readonly start: number;
  readonly end: number;
  /** The folded word first, then the forms it may come from, such as `popyt` for `popycie`. */
  readonly spellings: readonly [string, ...string[]];
}

const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:['’]\p{L}+)*|[\p{Sm}*/%^]|(?<!\p{L})-(?=\d)/gu;

/**
 * Noun and adjective endings after folding, so `a` also stands for `ą`. Two forms of one word take
 * their endings from the same set.
 */
const ENDINGS: Readonly<Record<Locale, readonly ReadonlySet<string>[]>> = {
  pl: [
    endings(
      '- a ach ami e ego ej em emu i ia iach iami ich ie iego iej iem iemu im imi iom iow iu',
      'o om ow owi u um y ych ym ymi',
    ),
  ],
  // demand and demands, utility and utilities, hypothesis and hypotheses
  en: [endings("- s es 's"), endings("y ies y's"), endings('is es')],
};

/** How the end of a Polish stem changes: `popycie` and `popyt`, `równowadze` and `równowaga`. */
const STEM_CHANGES: readonly (readonly [string, string])[] = [
  ['cie', 't'],
  ['dzie', 'd'],
  ['rze', 'r'],
  ['ce', 'k'],
  ['dze', 'g'],
  ['ek', 'k'],
];

const MIN_STEM_LETTERS = 3;

export function wordsOf(text: string, locale: Locale): readonly Word[] {
  return [...text.matchAll(WORD)].map(({ 0: raw, index }) => ({
    start: index,
    end: index + raw.length,
    spellings: spellingsOf(raw, locale),
  }));
}

/** True for two forms of one word. Words shorter than 3 letters have to be equal. */
export function isSameWord(a: Word, b: Word, locale: Locale): boolean {
  return a.spellings.some((one) => b.spellings.some((other) => isInflected(one, other, locale)));
}

/** True when both are the same words in the same order. */
export function areSameWords(a: readonly Word[], b: readonly Word[], locale: Locale): boolean {
  return (
    a.length === b.length &&
    a.every((word, index) => {
      const other = b[index];
      return other !== undefined && isSameWord(word, other, locale);
    })
  );
}

function spellingsOf(raw: string, locale: Locale): Word['spellings'] {
  const word = fold(raw).replaceAll('’', "'");
  if (locale === 'en') return [word];
  // `ę` becomes `ą`, because `błędu` is a form of `błąd`.
  const forms = [word, fold(raw.normalize('NFC').replace(/ę/giu, 'ą'))];
  const stems = forms.flatMap((form) =>
    STEM_CHANGES.filter(([changed]) => form.endsWith(changed)).map(
      ([changed, original]) => form.slice(0, -changed.length) + original,
    ),
  );
  return [word, ...new Set([...forms, ...stems].filter((form) => form !== word))];
}

function isInflected(a: string, b: string, locale: Locale): boolean {
  if (a === b) return true;
  let stem = 0;
  while (stem < a.length && a[stem] === b[stem]) stem += 1;
  for (; stem >= MIN_STEM_LETTERS; stem -= 1) {
    const [endingOfA, endingOfB] = [a.slice(stem), b.slice(stem)];
    if (ENDINGS[locale].some((set) => set.has(endingOfA) && set.has(endingOfB))) return true;
  }
  return false;
}

/** `-` is a form without an ending. */
function endings(...lines: readonly string[]): ReadonlySet<string> {
  return new Set(
    lines.flatMap((line) => line.split(' ')).map((ending) => (ending === '-' ? '' : ending)),
  );
}
