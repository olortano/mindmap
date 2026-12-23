import { fold } from '../knowledge/fold';
import { allNotes, type MapNote } from './map-note';
import { isSamePlace, type MaterialPart, type Place } from './place';
import { hasText, isSplitWord, joinLines, SLIDE_OF_SLIDES, withoutMarkup } from './sections';

/** One line of the material: a condition, an item of a list, a row of a table, a sentence. */
export interface Detail {
  readonly text: string;
  readonly place: Place;
}

export interface CheckedDetail extends Detail {
  /** The node that holds most of it. Null when the map lacks the detail. */
  readonly holder: MapNote | null;
  /** The node with the place of the detail that shares most with it. */
  readonly nearest: MapNote | null;
}

/** The line above or below a code, with the name of its language. */
const CODE_FENCE = /^\s*(?:`{3}|~{3})/;
/** The kind of a note in Obsidian: "[!warning]". */
const CALLOUT = /^\[!\w+\][+-]?\s*/;

/** Every line of the material with a word or a number that says something. */
export function detailsOf(parts: readonly MaterialPart[]): readonly Detail[] {
  return parts.flatMap(({ place, title, text }) => {
    const lines = [title ?? '', ...withoutSplits(text.split('\n'))]
      .filter((line) => !CODE_FENCE.test(line))
      .map((line) => withoutMarkup(line.replaceAll('\t', ' ').replace(/^[\s>#|-]+/, '')))
      .map((line) => line.replace(CALLOUT, '').replace(SLIDE_OF_SLIDES, ''))
      .filter(hasText);
    return lines
      .filter((line) => !isSlideNumber(line, place) && !isCounter(line, lines))
      .map((line) => ({ text: line, place }));
  });
}

/** "200" at the end of a line and "000 euro" below it, or "2" and "436 zł". */
const isSplitNumber = (line: string, next: string) =>
  /(?<!\d)\d{1,3}$/.test(line.trimEnd()) &&
  /^\s*(?:000(?!\d)|\d{3} (?:zł|PLN|EUR|euro|USD)(?!\p{L}))/u.test(next);

/** A word or a number that a PDF split between two lines is one detail with both of them. */
function withoutSplits(lines: readonly string[]): readonly string[] {
  const joined: string[] = [];
  for (const line of lines) {
    const last = joined.at(-1);
    if (last !== undefined && isSplitWord(last, line)) {
      joined[joined.length - 1] = joinLines(last, line);
    } else if (last !== undefined && isSplitNumber(last, line)) {
      joined[joined.length - 1] = `${last.trimEnd()} ${line.trimStart()}`;
    } else {
      joined.push(line);
    }
  }
  return joined;
}

/** The number that a slide or page prints on itself. */
function isSlideNumber(line: string, place: Place): boolean {
  return place.kind !== 'file' && line === `${place.number}`;
}

/** Cards on a slide are numbered 1, 2, 3 on lines of their own. The order of the notes says that. */
function isCounter(line: string, lines: readonly string[]): boolean {
  if (!/^\d{1,2}[.)]?$/.test(line)) return false;
  const number = Number.parseInt(line, 10);
  return lines.some(
    (other) => /^\d{1,2}[.)]?$/.test(other) && Math.abs(Number.parseInt(other, 10) - number) === 1,
  );
}

/**
 * Looks for each detail in the nodes that name its place. All its numbers must be there, and at least
 * `share` of its words: 1 for a map that quotes, less for one in the words of a model.
 */
export function checkDetails(
  parts: readonly MaterialPart[],
  notes: readonly MapNote[],
  share: number,
): readonly CheckedDetail[] {
  const read = allNotes(notes).map((note) => ({
    note,
    tokens: tokensOf([note.title.pl, note.title.en, note.note.pl, note.note.en].join('\n')),
  }));
  return detailsOf(parts).map((detail) => {
    const near = read.filter(({ note }) =>
      note.places.some((place) => isSamePlace(place, detail.place)),
    );
    const { words: all, numbers } = tokensOf(detail.text.replace(/^\d{1,3}[.)]\s+/, ''));
    const long = [...all].filter(({ length }) => length >= MIN_WORD);
    // "SEO" or "CPC" on a line of its own is a detail too.
    const words = new Set(long.length > 0 || numbers.size > 0 ? long : all);
    const has = (kind: 'words' | 'numbers', token: string) =>
      near.some(({ tokens }) => tokens[kind].has(token));
    const found = [...words].filter((word) => has('words', word)).length;
    const isKept =
      near.length > 0 &&
      found >= words.size * share &&
      [...numbers].every((number) => has('numbers', number));
    const overlap = ({ tokens }: (typeof near)[number]) =>
      [...words].filter((word) => tokens.words.has(word)).length +
      [...numbers].filter((number) => tokens.numbers.has(number)).length;
    const shares = near.map(overlap);
    const nearest = near[shares.indexOf(Math.max(...shares))]?.note ?? null;
    return { ...detail, holder: isKept ? nearest : null, nearest };
  });
}

/** Numbers in the notes that the material does not have. Nothing may come from outside it. */
export function addedNumbers(
  parts: readonly MaterialPart[],
  notes: readonly MapNote[],
): readonly { readonly note: MapNote; readonly number: string }[] {
  const lines = parts.flatMap(({ title, text }) => [title ?? '', ...text.split('\n')]);
  const known = tokensOf(withoutSplits(lines).join('\n'));
  const counted = parts.flatMap(({ place }) => (place.kind === 'file' ? [] : [`${place.number}`]));
  const allowed = new Set([...known.numbers, ...counted]);
  return allNotes(notes).flatMap((note) =>
    [...tokensOf(`${note.title.pl}\n${note.note.pl}`).numbers]
      // A model may count what the material lists: "3 filary".
      .filter((number) => !allowed.has(number) && Number(number) > 12)
      .map((number) => ({ note, number })),
  );
}

interface Tokens {
  readonly words: ReadonlySet<string>;
  readonly numbers: ReadonlySet<string>;
}

/** Polish words change their endings, and the start is enough to tell them apart. */
const STEM = 5;
const MIN_WORD = 4;

function tokensOf(text: string): Tokens {
  // "2 500 000" is one number, also with the spaces that do not break a line.
  const joined = text.replace(/(?<=\d)[ \u00A0\u202F](?=\d{3}(?!\d))/g, '');
  const words = fold(joined).match(/\p{L}+/gu) ?? [];
  return {
    words: new Set(words.map((word) => word.slice(0, STEM))),
    numbers: new Set((joined.match(/\d+/g) ?? []).map((run) => run.replace(/^0+(?=\d)/, ''))),
  };
}
