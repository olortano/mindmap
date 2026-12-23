import {
  addDays,
  type CivilDate,
  type ClockTime,
  civilDate,
  clockTime,
  DAYS_IN_WEEK,
  type Moment,
  partsOf,
  type Weekday,
  weekdayOf,
} from '../calendar/civil-date';
import { fold } from '../knowledge/fold';
import type { Subject } from '../knowledge/subject';
import { DEFAULT_WEIGHTS, type EntryDraft, type EntryKind } from './entry';

export type QuickAddProblem =
  /** Nothing names it: no subject, no kind and no words of the student's own. */
  | 'no-name'
  | 'no-date'
  | 'bad-date'
  | 'several-dates'
  | 'weekday-mismatch'
  | 'past'
  | 'bad-time'
  | 'bad-weight';

export type QuickAddResult =
  | { readonly ok: true; readonly draft: EntryDraft }
  | { readonly ok: false; readonly problem: QuickAddProblem };

type DateForm = 'with-year' | 'without-year' | 'relative';

type Meaning =
  | { readonly type: 'kind'; readonly kind: EntryKind }
  | { readonly type: 'weekday'; readonly weekday: Weekday; readonly isNextWeek: boolean }
  | { readonly type: 'date'; readonly date: CivilDate | null; readonly form: DateForm }
  /** Several days in one phrase, such as `15-17.06`. Only a list of phrases for files has it. */
  | { readonly type: 'days'; readonly form: DateForm }
  | { readonly type: 'time'; readonly time: ClockTime | null }
  | { readonly type: 'weight'; readonly weight: number | null };

/** Words from `start` up to `end`, which is not included. */
export type Found = Meaning & { readonly start: number; readonly end: number };

type Parts = Readonly<Record<string, string | undefined>>;

export interface Phrase {
  readonly pattern: RegExp;
  readonly read: (parts: Parts, today: CivilDate) => Meaning | null;
}

export interface Word {
  readonly raw: string;
  readonly key: string;
}

const KINDS_BY_PRIORITY: readonly (readonly [EntryKind, string])[] = [
  ['project', 'final project|projekt(?:u|y|em|ow)?|projekcie|projects?'],
  ['exam', 'final exam|egz|egzamin(?:u|y|em|ie|ow)?|exams?|finals?'],
  ['credit', 'zal|zalicze(?:nie|nia|niu|niem|n)|zaliczeniow(?:e|y|a|ego|ej|ym)|credits?'],
  [
    'test',
    'kol|kolo|kolokwi(?:um|a|ow|ach)|kolos(?:a|y|em|ie|ow)?|sprawdzian(?:u|y|em|ie|ow)?' +
      '|test(?:u|y|em|ow|s)?|tescie|midterms?',
  ],
  ['quiz', '(?:wejsciow|kartkow)(?:ka|ki|ke|ce|ek)|quiz(?:u|y|em|ie|ow|zes)?'],
  ['deadline', 'termin(?:u|y|em|ie|ow)?|deadlines?'],
];

const WEEKDAYS: readonly string[] = [
  'pn|pon|poniedzial(?:ek|ku|ki)|mon|mondays?',
  'wt|wtor(?:ek|ku|ki)|tue|tues|tuesdays?',
  'sr|sro|srod(?:a|e|y|zie)|wed|wednesdays?',
  String.raw`cz(?! \d+(?: |$))|czw|czwart(?:ek|ku|ki)|thu|thur|thurs|thursdays?`,
  'pt|pia|piat(?:ek|ku|ki)|fri|fridays?',
  'so|sob|sobo(?:ta|te|ty|cie)|sat|saturdays?',
  'nd|ndz|niedz|niedziel(?:a|e|i)|sun|sundays?',
];
const NEXT = 'next|(?:przyszl|nastepn)(?:y|a|e|ym|ej)';

export const MONTHS: readonly (readonly [string, string])[] = [
  ['sty|stycz(?:nia|en)', 'jan|january'],
  ['lut|lut(?:ego|y)', 'feb|february'],
  ['mar|mar(?:ca|zec)', 'mar|march'],
  ['kwi|kwie(?:tnia|cien)', 'apr|april'],
  ['maj|maja', 'may'],
  ['cze|czerw(?:ca|iec)', 'jun|june'],
  ['lip|lip(?:ca|iec)', 'jul|july'],
  ['sie|sierp(?:nia|ien)', 'aug|august'],
  ['wrz|wrze(?:snia|sien)', 'sep|sept|september'],
  ['paz|pazdziernika?', 'oct|october'],
  ['lis|listopada?', 'nov|november'],
  ['gru|grud(?:nia|zien)', 'dec|december'],
];

const RELATIVE_DATES: readonly (readonly [string, number])[] = [
  ['dzis|dzisiaj|today', 0],
  ['jutro|jutra|tomorrow|za dzien|in a day', 1],
  ['pojutrze|(?:the )?day after tomorrow', 2],
  ['za tydzien|in a week', DAYS_IN_WEEK],
];
const LONGEST_COUNT = 999;

const DAY = String.raw`(?<day>\d{1,2})(?:st|nd|rd|th)?`;
const YEAR = String.raw`(?: (?<year>\d{4})(?: ?r)?)?`;

const clockSource = (name: '' | 'end') =>
  String.raw`(?<${name}hours>\d{1,2})(?:(?<${name}mark>[:.])(?<${name}minutes>\d{1,2}))?(?: ?(?<${name}half>[ap])\.?m)?`;

/** With spaces around it, a dash can also stand between a time and a date. */
const CLOCK_DASH = String.raw`(?:\p{Pd}|(?<=[:.]\d\d) \p{Pd} (?=\d{1,2}:))`;

export const PHRASES_BY_PRIORITY: readonly Phrase[] = [
  phrase(
    String.raw`(?<label>(?:waga|wagi|wage|weight):? ?)?(?<value>-?\d+(?:[.,]\d+)?)(?<percent> ?%)?`,
    ({ label, value, percent }) =>
      label === undefined && percent === undefined
        ? null
        : { type: 'weight', weight: weightOf(Number(value?.replace(',', '.'))) },
  ),
  phrase(
    String.raw`(?<label>(?:o|at|godz|godzina|godzinie) |@ ?|godz\.)?` +
      `${clockSource('')}(?:${CLOCK_DASH}${clockSource('end')})?`,
    (parts) => (isClock(parts) ? { type: 'time', time: startOf(parts) } : null),
  ),
  phrase(
    String.raw`(?<day>\d{1,2})[./](?<month>\d{1,2})[./](?<year>\d{4}|\d{2})(?: ?r)?`,
    ({ day, month, year = '' }) =>
      onDate(civilDate(Number(year.padStart(4, '20')), Number(month), Number(day)), 'with-year'),
  ),
  phrase(String.raw`(?<year>\d{4})-(?<month>\d{1,2})-(?<day>\d{1,2})`, ({ year, month, day }) =>
    onDate(civilDate(Number(year), Number(month), Number(day)), 'with-year'),
  ),
  phrase(
    String.raw`(?<day>\d{1,2})(?<mark>[./])(?<month>\d{1,2})`,
    ({ day, mark, month = '' }, today) => {
      const time = isMonth(month) || mark === '/' ? null : timeOf(day, month);
      return time === null
        ? onDate(nextDateOn(Number(month), Number(day), today), 'without-year')
        : { type: 'time', time };
    },
  ),
  ...MONTHS.flatMap(([polish, english], index) => {
    const read = ({ day, year }: Parts, today: CivilDate) =>
      year === undefined
        ? onDate(nextDateOn(index + 1, Number(day), today), 'without-year')
        : onDate(civilDate(Number(year), index + 1, Number(day)), 'with-year');
    return [
      phrase(`${DAY} (?:of )?(?:${polish}|${english})${YEAR}`, read),
      // Only in English, because a folded `się 5` would be the fifth of August.
      phrase(`(?:${english}) ${DAY}${YEAR}`, read),
    ];
  }),
  ...RELATIVE_DATES.map(([source, days]) =>
    phrase(source, (_, today) => onDate(addDays(today, days), 'relative')),
  ),
  phrase(
    String.raw`(?:za|in) (?<count>\d+) (?:(?<weeks>tydzien|tygodnie|tygodni|tyg|weeks?)|dzien|dni|days?)`,
    ({ count, weeks }, today) => {
      const days = Number(count) * (weeks === undefined ? 1 : DAYS_IN_WEEK);
      return onDate(Number(count) > LONGEST_COUNT ? null : addDays(today, days), 'relative');
    },
  ),
  ...WEEKDAYS.map((names, index) =>
    phrase(`(?<next>(?:${NEXT}) )?(?:${names})`, ({ next }) => ({
      type: 'weekday',
      weekday: index as Weekday,
      isNextWeek: next !== undefined,
    })),
  ),
  ...KINDS_BY_PRIORITY.map(([kind, names]) => phrase(names, () => ({ type: 'kind', kind }))),
];

export const CONNECTING = new Set(
  'w we o na z ze do dnia dzien dniu godz ten ta te on at by in for the this of'.split(' '),
);

const SEPARATOR = /^[\p{Pd},;:|]+$/u;

/**
 * Reads one line such as `mikro kolokwium pt 10:00` or `stats exam Fri 14:30`, in Polish, English or a
 * mix. Words it does not know become the note.
 */
export function parseQuickAdd(
  text: string,
  subjects: readonly Subject[],
  now: Moment,
): QuickAddResult {
  const words = wordsOf(text);
  const { meanings, isRead } = readPhrases(words, now.date);
  const own = words.filter((_, index) => !isRead[index]);
  const subject = findSubject(own, subjects);
  const title = subject === null ? [] : titleWordsOf(subject);
  const note = noteOf(
    words,
    words.map(({ key }, index) => isRead[index] === true || fitOf(key, title) > 0),
  );

  const kinds = kindsOf(meanings);
  const times = meanings.flatMap((item) => (item.type === 'time' ? [item.time] : []));
  const weights = meanings.flatMap((item) => (item.type === 'weight' ? [item.weight] : []));
  const dates = meanings.flatMap((item) => (item.type === 'date' ? [item.date] : []));
  const weekdays = meanings.flatMap((item) => (item.type === 'weekday' ? [item] : []));

  if (dates.includes(null)) return rejected('bad-date');
  const [time = null] = times;
  if (times.includes(null) || times.length > 1) return rejected('bad-time');
  const kind = kinds.at(-1) ?? 'deadline';
  const [weight = DEFAULT_WEIGHTS[kind]] = weights;
  if (weight === null || weights.length > 1) return rejected('bad-weight');

  const named = dates.length > 0 ? dates : weekdays.map((item) => dateOfWeekday(item, time, now));
  const [date = null] = named;
  if (new Set(named).size > 1) return rejected('several-dates');
  if (date !== null && weekdays.some(({ weekday }) => weekday !== weekdayOf(date))) {
    return rejected('weekday-mismatch');
  }
  if (subject === null && kinds.length === 0 && !/[^\p{P}\s]/u.test(note)) {
    return rejected('no-name');
  }
  if (date === null) return rejected('no-date');
  if (date < now.date || (date === now.date && hasPassed(time, now))) return rejected('past');
  return { ok: true, draft: { subjectId: subject?.id ?? null, kind, note, date, time, weight } };
}

function rejected(problem: QuickAddProblem): QuickAddResult {
  return { ok: false, problem };
}

export function phrase(source: string, read: Phrase['read']): Phrase {
  return { pattern: new RegExp(`(?:${source})(?= |$)`, 'uy'), read };
}

export function wordsOf(text: string): readonly Word[] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((raw) => {
      // Folding can leave a space behind, for example from a lone accent.
      const key = fold(raw)
        .replace(/\s/g, '')
        .replace(/[.,;:!?]$/, '');
      return { raw, key: key || raw };
    });
}

export function readPhrases(
  words: readonly Word[],
  today: CivilDate,
  phrases = PHRASES_BY_PRIORITY,
): { readonly meanings: readonly Found[]; readonly isRead: readonly boolean[] } {
  const line = words.map(({ key }) => key).join(' ');
  const meanings: Found[] = [];
  const kinds: EntryKind[] = [];
  const isRead: boolean[] = [];
  let offset = 0;
  for (let index = 0; index < words.length; index = isRead.length) {
    const found = readPhraseAt(line, offset, today, phrases);
    if (found === null || isSpareKind(found.meaning, kinds)) {
      isRead.push(false);
      offset += (words[index]?.key.length ?? 0) + 1;
    } else {
      isRead.push(...found.text.split(' ').map(() => true));
      meanings.push({ ...found.meaning, start: index, end: isRead.length });
      if (found.meaning.type === 'kind') kinds.push(found.meaning.kind);
      offset += found.text.length + 1;
    }
  }
  return { meanings, isRead };
}

function readPhraseAt(
  line: string,
  offset: number,
  today: CivilDate,
  phrases: readonly Phrase[],
): { readonly meaning: Meaning; readonly text: string } | null {
  for (const { pattern, read } of phrases) {
    pattern.lastIndex = offset;
    const match = pattern.exec(line);
    const meaning = match && read(match.groups ?? {}, today);
    if (match && meaning) return { meaning, text: match[0] };
  }
  return null;
}

export function kindsOf(meanings: readonly Meaning[]): readonly EntryKind[] {
  return meanings.flatMap((item) => (item.type === 'kind' ? [item.kind] : []));
}

/** The first kind wins, but `termin egzaminu` is an exam and not just any deadline. */
function isSpareKind(meaning: Meaning, earlier: readonly EntryKind[]): boolean {
  if (meaning.type !== 'kind') return false;
  return meaning.kind === 'deadline'
    ? earlier.length > 0
    : earlier.some((kind) => kind !== 'deadline');
}

export function onDate(date: CivilDate | null, form: DateForm): Meaning {
  return { type: 'date', date, form };
}

function timeOf(hours: string | undefined, minutes: string, half?: string): ClockTime | null {
  if (minutes.length !== 2) return null;
  const hour = Number(hours);
  if (half === undefined) return clockTime(hour, Number(minutes));
  if (hour < 1 || hour > 12) return null;
  return clockTime((hour % 12) + (half === 'p' ? 12 : 0), Number(minutes));
}

function isMonth(text: string): boolean {
  return Number(text) >= 1 && Number(text) <= 12;
}

/** Tells `14:30`, `o 10`, `2pm` and `14.30-16.00` from plain numbers and from dates. */
function isClock({ label, mark, minutes = '', half, endhours, endmark, endhalf }: Parts): boolean {
  if (label !== undefined || half !== undefined || endhalf !== undefined) return true;
  if (mark === '.') return endhours !== undefined && !isMonth(minutes);
  return mark === ':' || endmark === ':';
}

/** Null when either end of the range is not a time. */
function startOf(parts: Parts): ClockTime | null {
  const { hours, minutes = '00', endhours, endminutes = '00', endhalf } = parts;
  const { half = endhalf && halfBefore(hours, endhours, endhalf) } = parts;
  const start = timeOf(hours, minutes, half);
  return endhours === undefined || timeOf(endhours, endminutes, endhalf) !== null ? start : null;
}

/** `2-4pm` starts in the afternoon and `11-1pm` in the morning. */
function halfBefore(hours: string | undefined, endHours: string | undefined, endHalf: string) {
  if (Number(hours) % 12 <= Number(endHours) % 12) return endHalf;
  return endHalf === 'p' ? 'a' : 'p';
}

function weightOf(value: number): number | null {
  return Number.isInteger(value) && value >= 1 && value <= 100 ? value : null;
}

const MAX_YEARS_BETWEEN_LEAP_DAYS = 8;

function nextDateOn(month: number, day: number, today: CivilDate): CivilDate | null {
  const { year } = partsOf(today);
  for (let ahead = 0; ahead <= MAX_YEARS_BETWEEN_LEAP_DAYS; ahead += 1) {
    const date = civilDate(year + ahead, month, day);
    if (date !== null && date >= today) return date;
  }
  return null;
}

function dateOfWeekday(
  { weekday, isNextWeek }: { readonly weekday: Weekday; readonly isNextWeek: boolean },
  time: ClockTime | null,
  now: Moment,
): CivilDate {
  const ahead = weekday - weekdayOf(now.date);
  if (isNextWeek) return addDays(now.date, ahead + DAYS_IN_WEEK);
  const isGone = ahead < 0 || (ahead === 0 && hasPassed(time, now));
  return addDays(now.date, isGone ? ahead + DAYS_IN_WEEK : ahead);
}

function hasPassed(time: ClockTime | null, now: Moment): boolean {
  return time !== null && time < now.time;
}

export function findSubject(words: readonly Word[], subjects: readonly Subject[]): Subject | null {
  const fits = subjects
    .map((subject) => {
      const title = titleWordsOf(subject);
      return { subject, fit: words.reduce((sum, { key }) => sum + fitOf(key, title), 0) };
    })
    .filter(({ fit }) => fit > 0)
    .sort((a, b) => b.fit - a.fit);
  const [best, second] = fits;
  return best && best.fit !== second?.fit ? best.subject : null;
}

export function titleWordsOf({ title }: Subject): readonly string[] {
  return fold(`${title.pl} ${title.en}`).split(/[^\p{L}\p{N}]+/u);
}

export function fitOf(word: string, title: readonly string[]): number {
  if (!/^\p{L}{3,}$/u.test(word) || CONNECTING.has(word)) return 0;
  if (title.includes(word)) return 2;
  return title.some((name) => isShortFor(word, name) || isInflected(word, name)) ? 1 : 0;
}

function isShortFor(word: string, name: string): boolean {
  return name.startsWith(word) || (/.{4}s$/u.test(word) && name.startsWith(word.slice(0, -1)));
}

const MIN_SHARED_LETTERS = 4;
const MAX_ENDING_LETTERS = 2;

function isInflected(word: string, name: string): boolean {
  let shared = 0;
  while (shared < word.length && word[shared] === name[shared]) shared += 1;
  const ending = Math.max(word.length, name.length) - shared;
  return shared >= MIN_SHARED_LETTERS && ending <= MAX_ENDING_LETTERS;
}

export function noteOf(words: readonly Word[], isUsed: readonly boolean[]): string {
  const kept: string[] = [];
  let isNextUsed = false;
  for (let index = words.length - 1; index >= 0; index -= 1) {
    const { raw, key } = words[index] ?? { raw: '', key: '' };
    isNextUsed = isUsed[index] === true || (isNextUsed && CONNECTING.has(key));
    if (!isNextUsed) kept.push(raw);
  }
  kept.reverse();
  const isOwn = (word: string) => !SEPARATOR.test(word);
  return kept
    .slice(Math.max(0, kept.findIndex(isOwn)), kept.findLastIndex(isOwn) + 1)
    .join(' ')
    .replace(/[,;:]$/, '');
}
