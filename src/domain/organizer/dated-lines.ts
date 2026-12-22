import { type CivilDate, civilDate, weekdayOf } from '../calendar/civil-date';
import type { Subject } from '../knowledge/subject';
import { DEFAULT_WEIGHTS, type EntryDraft } from './entry';
import {
  CONNECTING,
  type Found,
  findSubject,
  fitOf,
  kindsOf,
  MONTHS,
  noteOf,
  onDate,
  PHRASES_BY_PRIORITY,
  type Phrase,
  phrase,
  type QuickAddProblem,
  readPhrases,
  titleWordsOf,
  type Word,
  wordsOf,
} from './quick-add';

export interface TextLine {
  /** Counts from 1, as an editor does. */
  readonly number: number;
  readonly text: string;
}

export interface ReadLine extends TextLine {
  readonly draft: EntryDraft;
}

export interface UnreadLine extends TextLine {
  readonly problem: Exclude<QuickAddProblem, 'past' | 'no-name'>;
}

export interface DatedLines {
  readonly read: readonly ReadLine[];
  readonly unread: readonly UnreadLine[];
}

const ENGLISH_MONTH = MONTHS.map(([, english]) => english).join('|');
const MONTH = MONTHS.flat().join('|');
const IS_MONTH = new RegExp(`^(?:${MONTH})$`, 'u');

const ORDINAL = '(?:st|nd|rd|th)?';
const MONTH_NUMBER = '(?:0?[1-9]|1[0-2])';
const REST_OF_DATE =
  String.raw`(?:[./]${MONTH_NUMBER}(?:[./](?:\d{4}|\d{2})|\.(?=\p{Pd}))?` +
  String.raw`| (?:of )?(?:${MONTH})(?: \d{4})?)`;
const JOIN = String.raw` ?\p{Pd} ?| , | (?:do|to|till|until|i|oraz|lub|albo|and|or) `;
/** After these a number is the first day of a range, and in `Kolokwium 2 - 15.06` it is not. */
const BEFORE_RANGE = String.raw`(?<=^|[\p{Pd}|(\[] |(?:^| )(?:od|from|dniach) )`;

const PHRASES_IN_FILES: readonly Phrase[] = [
  phrase(
    String.raw`(?<whole>(?:(?<lead>${BEFORE_RANGE})|)(?<from>\d{1,2})${ORDINAL}(?<rest>${REST_OF_DATE})?(?: ?r)?` +
      String.raw`(?<join>${JOIN})(?<to>\d{1,2})${ORDINAL}${REST_OF_DATE})(?: ?r)?`,
    readRange,
  ),
  phrase(
    String.raw`(?<whole>(?:${ENGLISH_MONTH}) (?<lead>)(?<from>\d{1,2})${ORDINAL}` +
      String.raw`(?<join>${JOIN})(?<rest>(?:${ENGLISH_MONTH}) )?(?<to>\d{1,2})${ORDINAL}(?: \d{4})?)`,
    readRange,
  ),
  phrase(
    String.raw`(?<day>\d{1,2})-(?<month>\d{1,2})-(?<year>\d{4})(?: ?r)?`,
    ({ year, month, day }) =>
      onDate(civilDate(Number(year), Number(month), Number(day)), 'with-year'),
  ),
  ...PHRASES_BY_PRIORITY,
  phrase('prezentacj(?:a|i|e|o|om|ami|ach)|presentations?', () => ({
    type: 'kind',
    kind: 'project',
  })),
];
/** The app has no such kind, so the word also stays in the title. */
const IS_PRESENTATION = /^(?:prezentacj|presentation)/;

/** Reads each line with a date in a file, in Polish, English or a mix, and says why it left one out. */
export function readDatedLines(
  text: string,
  subjects: readonly Subject[],
  today: CivilDate,
): DatedLines {
  const read: ReadLine[] = [];
  const unread: UnreadLine[] = [];
  text.split(/\r\n|\n|\r/).forEach((raw, index) => {
    const line = { number: index + 1, text: raw.trim() };
    if (!/[\p{L}\p{N}]/u.test(line.text)) return;
    const result = readLine(line.text, subjects, today);
    if (typeof result === 'string') unread.push({ ...line, problem: result });
    else read.push({ ...line, draft: result });
  });
  return { read, unread };
}

function readLine(
  text: string,
  subjects: readonly Subject[],
  today: CivilDate,
): EntryDraft | UnreadLine['problem'] {
  // Every date has a digit, and most lines of a long file of notes have none.
  if (!/\p{N}/u.test(text)) return 'no-date';
  const words = withoutNumber(wordsOf(separate(text.replace(BULLET, ''), subjects, today)), today);
  const { meanings: found, isRead } = readPhrases(words, today, PHRASES_IN_FILES);

  const places = placesOf(words, found);
  const days = chosenDays(found, places);
  if (days.length === 0) return 'no-date';
  const dates = days.flatMap((item) => (item.type === 'date' ? [item.date] : []));
  if (dates.includes(null)) return 'bad-date';
  const times = found.flatMap((item) => (item.type === 'time' ? [item.time] : []));
  const [time = null] = times;
  if (times.includes(null) || times.length > 1) return 'bad-time';
  const kind = kindsOf(found).at(-1) ?? 'deadline';
  const weights = found.flatMap((item) => (item.type === 'weight' ? [item.weight] : []));
  const [weight = DEFAULT_WEIGHTS[kind]] = weights;
  if (weight === null || weights.length > 1) return 'bad-weight';
  const [date = null] = dates;
  if (date === null || dates.length < days.length || new Set(dates).size > 1) {
    return 'several-dates';
  }
  // `cz. II`, `so` and `śr.` have other meanings too, unless they stand beside the date.
  const otherWeekdays = found.filter(
    (item) => item.type === 'weekday' && item.weekday !== weekdayOf(date),
  );
  const placesOfDays = new Set(days.map(({ start }) => places[start]));
  const isSurelyWeekday = ({ start, end }: Found) =>
    placesOfDays.has(places[start]) || words.slice(start, end).some(({ key }) => key.length > 4);
  if (otherWeekdays.some(isSurelyWeekday)) return 'weekday-mismatch';

  const isUsed = [...isRead];
  const used = new Set<Found>(days);
  for (const item of [...found.filter(isDays), ...otherWeekdays]) {
    if (!used.has(item)) isUsed.fill(false, item.start, item.end);
  }
  const subject = findSubject(
    words.filter((_, index) => !isUsed[index]),
    subjects,
  );
  if (subject !== null) markSubject(words, titleWordsOf(subject), isUsed);
  words.forEach(({ key }, index) => {
    if (IS_PRESENTATION.test(key)) isUsed[index] = false;
  });
  const note = shortTitle(tidy(noteOf(words, isUsed)));
  return { subjectId: subject?.id ?? null, kind, note, date, time, weight };
}

const MAX_TITLE_CHARACTERS = 120;

export function shortTitle(text: string): string {
  if (text.length <= MAX_TITLE_CHARACTERS) return text;
  const start = text.slice(0, MAX_TITLE_CHARACTERS - 1).replace(/\p{Surrogate}$/u, '');
  return `${start.trimEnd()}…`;
}

const HAS_YEAR = /\d{4}|[./]\d{1,2}[./]\d/;

function readRange({ whole = '', lead, from, rest, join = '', to }: Parameters<Phrase['read']>[0]) {
  const range = {
    type: 'days',
    form: HAS_YEAR.test(whole) ? 'with-year' : 'without-year',
  } as const;
  if (join === ' , ') return lead === undefined || HAS_YEAR.test(rest ?? '') ? null : range;
  if (rest !== undefined || !join.includes(' ')) return range;
  if (Number(from) >= Number(to)) return null;
  // A dash or `do` often stands between a title that ends with a number and its date.
  const canEndTitle = /\p{Pd}|do|to|till|until/u.test(join);
  return canEndTitle && lead === undefined && Number(from) < 10 ? null : range;
}

type Days = Extract<Found, { type: 'date' | 'days' }>;

function isDays(item: Found): item is Days {
  return item.type === 'date' || item.type === 'days';
}

/** Relative words are left out, because nobody knows on which day the file was written. */
function chosenDays(found: readonly Found[], places: readonly number[]): readonly Days[] {
  const all = found.filter(isDays).filter(({ form }) => form !== 'relative');
  const full = all.filter(({ form }) => form === 'with-year');
  if (full.length > 0) return full;
  const [first] = all;
  return first && places[first.start] === 0 ? [first] : all;
}

const LOOSE = /^[\p{Pd},;:|./*•·()[\]]+$/u;

/**
 * For each word, how many words of the line's content come before it. Two words with the same place
 * have only separators, prepositions, days and hours between them.
 */
function placesOf(words: readonly Word[], found: readonly Found[]): readonly number[] {
  const isContent = words.map(({ key }) => !LOOSE.test(key) && !CONNECTING.has(key));
  for (const { type, start, end } of found) {
    if (type !== 'kind' && type !== 'weight') isContent.fill(false, start, end);
  }
  let count = 0;
  return isContent.map((counts) => {
    const place = count;
    if (counts) count += 1;
    return place;
  });
}

/** Marks one mention only, so `Statystyka: statystyki opisowe` keeps its title. */
function markSubject(words: readonly Word[], title: readonly string[], isUsed: boolean[]): void {
  let best = { fit: 0, indexes: [] as number[] };
  let mention = { fit: 0, indexes: [] as number[] };
  words.forEach(({ raw, key }, index) => {
    const fit = isUsed[index] ? 0 : fitOf(key, title);
    if (fit > 0) {
      mention.fit += fit;
      mention.indexes.push(index);
      if (mention.fit > best.fit) best = mention;
    }
    const isInside = fit > 0 || CONNECTING.has(key) || /^[()[\]]$/.test(key);
    if (!isInside || /[\p{Pd},;:|]$/u.test(raw)) mention = { fit: 0, indexes: [] };
  });
  for (const index of best.indexes) isUsed[index] = true;
}

const BULLET = /^(?:[-–—*•·▪◦‣]\s*)*(?:\[[ xX✓]?\]\s*)?(?:(?:\d{1,3}|\p{L})\)\s*)?/u;

/** `1. 15.06.2026` is the first item of a list. `15. czerwca` is a date, and `2. termin` a second try. */
function withoutNumber(words: readonly Word[], today: CivilDate): readonly Word[] {
  const [first, second] = words;
  if (!first || !second || !/^\d{1,3}\.$/.test(first.raw)) return words;
  const rest = words.slice(1);
  if (second.key === 'termin') return words;
  const isDay =
    IS_MONTH.test(second.key) && readPhrases(rest.slice(0, 3), today).meanings[0]?.start !== 0;
  return isDay ? words : rest;
}

const FULL_DATE = String.raw`(?:\d{1,2}[./]\d{1,2}[./](?:\d{4}|\d{2})|\d{1,2}-\d{1,2}-\d{4}|\d{4}-\d{1,2}-\d{1,2})`;
const DAY_AND_MONTH = String.raw`\d{1,2}[./]${MONTH_NUMBER}`;
const CLOCK = String.raw`\d{1,2}:\d{2}`;
const after = (source: string) => String.raw`(?<=(?<![\d./:-])${source}(?:r\.?|\.)?\p{Pd})`;
/** Each pattern starts with the dash, because WebKit is slow to look behind every character. */
const DASH_BETWEEN_FIELDS = new RegExp(
  String.raw`\p{Pd}(?:${[
    // Without a space, `2-15.06.2026` is a range of days.
    String.raw`${after(FULL_DATE)}(?=\S)(?!\d{1,2}(?![\d./:-]))`,
    String.raw`(?<=\S\p{Pd})(?<!(?<![\d./:-])\d{1,2}\p{Pd})(?=${FULL_DATE}(?!\d))`,
    String.raw`${after(DAY_AND_MONTH)}(?=\p{L}|${CLOCK})`,
    String.raw`${after(CLOCK)}(?=\p{L})`,
    String.raw`(?<=(?<!\d)\d{4}\p{Pd})(?=\p{L})`,
    String.raw`(?<=\p{L}\p{Pd})(?=${DAY_AND_MONTH}(?![\d./:])|${CLOCK})`,
    String.raw`(?<=[\p{L})\]][–—])(?=[\p{L}([])`,
  ].join('|')})`,
  'gu',
);
const COLON_BETWEEN_FIELDS = new RegExp(
  String.raw`:(?=[\p{L}\p{N}])(?:(?<!\d:)|(?!\d)|(?<=${FULL_DATE}:))`,
  'gu',
);
/** Any comma but the one in `12,5` or `1,2,3`. */
const COMMA_BETWEEN_FIELDS = /,(?=\S)(?!(?<=(?<![\d./:-])\d{1,3},)\d{1,2}(?![\d./:-]))|;(?=\S)/gu;

/** Puts spaces between fields, so that each one is made of whole words. */
function separate(text: string, subjects: readonly Subject[], today: CivilDate): string {
  return (
    text
      .replace(/(?<![\d.])(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{4})(?!\d)/g, '$1.$2.$3')
      .replace(/\S+/g, (chunk) => separateHyphens(chunk, subjects, today))
      .replace(DASH_BETWEEN_FIELDS, ' $& ')
      .replace(COLON_BETWEEN_FIELDS, ': ')
      .replace(COMMA_BETWEEN_FIELDS, '$& ')
      .replace(/\|/g, ' | ')
      // A comma belongs to its word, except in `15, 16 czerwca`.
      .replace(/(\d),\s(?=\d{1,2}(?:[./]\d|\s\p{L}))/gu, '$1 , ')
      .replace(/(\d ?r)\.(?=[,;:)\]])/g, '$1')
      .replace(/[([](?<=(?:^|[\s([]).)/g, '$& ')
      .replace(/[)\]](?=$|[\s,;:.)\]])/g, ' $& ')
  );
}

/** Splits `Statystyka-egzamin` but not `e-commerce`. */
function separateHyphens(chunk: string, subjects: readonly Subject[], today: CivilDate): string {
  if (!/\p{L}-\p{L}/u.test(chunk)) return chunk;
  const hasDate = /\d[./-]\d/.test(chunk);
  const isKind = (text = '') =>
    readPhrases(wordsOf(text), today, PHRASES_IN_FILES).meanings[0]?.type === 'kind';
  const isKnown = (text = '') => isKind(text) || findSubject(wordsOf(text), subjects) !== null;
  const parts = chunk.split(/(\P{L}+)/u);
  return parts
    .map((part, index) => {
      if (part !== '-') return part;
      const [left, right] = [parts[index - 1], parts[index + 1]];
      const isBetweenFields =
        (isKind(left) && (hasDate || isKnown(right))) ||
        (isKind(right) && (hasDate || isKnown(left)));
      return isBetweenFields ? ' - ' : part;
    })
    .join('');
}

/** Removes what is left around the words that were taken out: `a | - ( ) b,` becomes `a | b`. */
function tidy(note: string): string {
  const kept: string[] = [];
  const endsField = () => {
    const last = kept.at(-1);
    return last === undefined || /[\p{Pd},;:|([]$/u.test(last);
  };
  const dropSeparators = () => {
    while (kept.length > 0 && LOOSE.test(kept.at(-1) ?? '') && !/[()[\]]/.test(kept.at(-1) ?? '')) {
      kept.pop();
    }
    const last = kept.pop();
    if (last !== undefined) kept.push(last.replace(/[,;:]$/, ''));
  };
  for (const word of note.split(' ')) {
    if (/^[)\]]$/.test(word)) {
      dropSeparators();
      if (/^[([]$/.test(kept.at(-1) ?? '')) kept.pop();
      else if (kept.length > 0) kept.push(word);
    } else if (/^[([]$/.test(word) || !LOOSE.test(word) || !endsField()) {
      kept.push(word);
    }
  }
  dropSeparators();
  while (/^[([]$/.test(kept.at(-1) ?? '')) {
    kept.pop();
    dropSeparators();
  }
  return kept
    .join(' ')
    .replace(/([([]) /g, '$1')
    .replace(/ (?=[,;:.)\]](?: |$))/g, '');
}
