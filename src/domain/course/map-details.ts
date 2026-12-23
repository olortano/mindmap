import { fold } from '../knowledge/fold';
import { allNotes, type MapNote } from './map-note';
import { isSamePlace, type MaterialPart, type Place } from './place';
import { hasText, withoutMarkup } from './sections';

/** One line of the material: a condition, an item of a list, a row of a table, a sentence. */
export interface Detail {
  readonly text: string;
  readonly place: Place;
}

export interface CheckedDetail extends Detail {
  /** The node that holds most of it. Null when the map lacks the detail. */
  readonly holder: MapNote | null;
}

/** Every line of the material with a word or a number that says something. */
export function detailsOf(parts: readonly MaterialPart[]): readonly Detail[] {
  return parts.flatMap(({ place, title, text }) => {
    const lines = [title ?? '', ...text.split('\n')]
      .map((line) => withoutMarkup(line.replaceAll('\t', ' ').replace(/^[\s>#|-]+/, '')))
      .filter((line) => hasText(line) && !isSlideNumber(line, place));
    return lines.filter((line) => !isCounter(line, lines)).map((line) => ({ text: line, place }));
  });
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
    const { words, numbers } = tokensOf(detail.text.replace(/^\d{1,3}[.)]\s+/, ''));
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
    const [holder] = near.toSorted((a, b) => overlap(b) - overlap(a));
    return { ...detail, holder: isKept ? (holder?.note ?? null) : null };
  });
}

/** Numbers in the notes that the material does not have. Nothing may come from outside it. */
export function addedNumbers(
  parts: readonly MaterialPart[],
  notes: readonly MapNote[],
): readonly { readonly note: MapNote; readonly number: string }[] {
  const known = tokensOf(parts.map(({ title, text }) => `${title ?? ''}\n${text}`).join('\n'));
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
    words: new Set(
      words.filter(({ length }) => length >= MIN_WORD).map((word) => word.slice(0, STEM)),
    ),
    numbers: new Set((joined.match(/\d+/g) ?? []).map((run) => run.replace(/^0+(?=\d)/, ''))),
  };
}
