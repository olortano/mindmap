import type { Place } from './place';

/** Text under one title. Every reader of a file ends with a tree of these. */
export interface Section extends Content {
  readonly title: string;
}

export interface Content {
  /** Where the title and the paragraphs come from. */
  readonly places: readonly Place[];
  readonly paragraphs: readonly string[];
  readonly children: readonly Section[];
}

/** What a reader sees on a page before it looks for meaning. */
export type Block = { readonly places: readonly Place[] } & (
  | { readonly kind: 'line'; readonly text: string; readonly isApart: boolean }
  /** A mark such as "2)", or "•" for every bullet. A higher level is deeper. */
  | { readonly kind: 'item'; readonly text: string; readonly mark: string; readonly level: number }
  | { readonly kind: 'table'; readonly rows: readonly (readonly string[])[] }
  /** A lower rank is a higher heading. Only the order of the ranks matters. */
  | { readonly kind: 'heading'; readonly text: string; readonly rank: number }
);

export type Line = Extract<Block, { kind: 'line' }>;
export type Item = Extract<Block, { kind: 'item' }>;
export type Table = Extract<Block, { kind: 'table' }>;

export const hasText = (text: string) => /[\p{L}\p{N}]/u.test(text);

/** Text of a file that no reader may trip over. */
export const readable = (text: string) =>
  text.replace(/\p{Surrogate}|[\u00AD\u200B-\u200D\u2060\uFEFF]/gu, '').replace(/\r\n?/g, '\n');

const SPLIT_WORD = /\p{L}-$/u;

export const isSplitWord = (line: string, next: string) =>
  SPLIT_WORD.test(line) && /^\p{Ll}/u.test(next);

/** One text again from two lines of it. The hyphen of an address, or of "e-klient", belongs to it. */
export function joinLines(line: string, next: string): string {
  if (!isSplitWord(line, next)) return `${line} ${next}`;
  return `${/\/\S*$|(?<!\p{L})\p{L}-$/u.test(line) ? line : line.slice(0, -1)}${next}`;
}

export function placesOf(
  parts: readonly { readonly places: readonly Place[] }[],
): readonly Place[] {
  const found = new Map<string, Place>();
  for (const place of parts.flatMap(({ places }) => places)) {
    const key = `${place.kind === 'file' ? '' : place.number}|${place.file}`;
    if (!found.has(key)) found.set(key, place);
  }
  return [...found.values()];
}

const COUNTER = /^\d{1,2}[.)]?$/;

/** Cards on a slide are numbered 1, 2, 3 on lines of their own. The order of the notes says that. */
export function countersOf(lines: readonly string[]): ReadonlySet<string> {
  const counters = lines.filter((line) => COUNTER.test(line));
  const values = new Set(counters.map((line) => Number.parseInt(line, 10)));
  return new Set(
    counters.filter((line) => {
      const value = Number.parseInt(line, 10);
      return values.has(value - 1) || values.has(value + 1);
    }),
  );
}

/** Every repetition stops at its own closing mark, so a long line takes linear time. */
export function withoutMarkup(text: string): string {
  return text
    .replace(/!\[[^[\]]*\](?:\([^()]*\)|\[[^[\]]*\])/g, '')
    .replace(/!\[\[[^[\]]*\]\]/g, '')
    .replace(/\[\[(?:[^[\]|]*\|)?([^[\]|]*)\]\]/g, '$1')
    .replace(/\[\^[^[\]]*\]/g, '')
    .replace(/\[([^[\]]*)\](?:\([^()]*\)|\[[^[\]]*\])/g, '$1')
    .replace(/<(https?:[^<>\s]*)>/g, '$1')
    .replace(/<!--|-->|<\/?[a-z][a-z0-9]{0,15}(?:\s+[\w-]{1,30}=[^<>]{0,300})?\s?\/?>/gi, ' ')
    .replace(/(\*\*|__|~~|==)(?=\S)([^*_~=]{1,500})\1/g, '$2')
    .replace(/(?<![\p{L}\p{N}*])\*([^\s*][^*]{0,500})\*(?![\p{L}\p{N}*])/gu, '$1')
    .replace(/(?<![\p{L}\p{N}_])_([^\s_][^_]{0,500})_(?![\p{L}\p{N}_])/gu, '$1')
    .replace(/`+/g, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!|~])/g, '$1')
    .replaceAll('&nbsp;', ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const endsSentence = (text: string) => /[.!?…:;]["”»)]?$/.test(text);

/** "Bibliografia (2/3)": which of the slides with this title it is. */
export const SLIDE_OF_SLIDES = /\s*\(\d{1,2}\s?\/\s?\d{1,2}\)$|(?<=[?!])\s+\d{1,2}\/\d{1,2}$/;

export function firstSentence(text: string): string {
  return text.slice(0, sentenceEnds(text)[0]).trim();
}

/** The abbreviations after which a sentence goes on, also before a capital letter or a number. */
const ABBREVIATIONS = new Set([
  ...['np', 'm.in', 'tzn', 'tj', 'tzw', 'prof', 'dr', 'hab', 'mgr', 'inż', 'art', 'ust', 'pkt'],
  ...['nr', 'ul', 'św', 'im', 'red', 'str', 'por', 'zob', 'rys', 'tab', 'ok', 'al'],
  ...['e.g', 'i.e', 'vs', 'fig', 'eq', 'no', 'mr', 'mrs', 'ms', 'cf', 'ph', 'ch', 'sec', 'p', 'pp'],
]);
const SENTENCE_END = /[.!?…]["”»)]?(?=\s+["„«(]?[\p{Lu}\p{N}]|$)/gu;

export function sentenceEnds(text: string): readonly number[] {
  return [...text.matchAll(SENTENCE_END)].flatMap(({ 0: mark, index }) => {
    const before = text.slice(Math.max(0, index - 10), index);
    const word = /[\p{L}.]{1,10}$/u.exec(before)?.[0] ?? '';
    // The number of an item in a list, or of a section: "§ 1.", "Art. 127."
    const isNumber = /(?:^|[.§] ?)\d{1,4}$/.test(before) && (index < 10 || /[.§]/.test(before));
    const isShortened = ABBREVIATIONS.has(word.toLowerCase()) || /^\p{Lu}$/u.test(word);
    const goesOn = mark === '.' && (isNumber || isShortened);
    return goesOn ? [] : [index + mark.length];
  });
}

/** Where to cut a text over `max`: after a sentence, else after a word, else between characters. */
export function cutPlace(text: string, max: number): number {
  // One more character shows whether the last sentence really ends here.
  const start = text.slice(0, max);
  const sentence = sentenceEnds(start).findLast((end) => end < max || /\s/.test(text[max] ?? ' '));
  if (sentence !== undefined && sentence > max / 3) return sentence;
  const space = start.lastIndexOf(' ');
  if (space > max / 3) return space;
  return /[\uD800-\uDBFF]$/.test(start) ? max - 1 : max;
}

export function shorten(text: string, max: number): string {
  const characters = [...text.slice(0, max * 2 + 2)];
  if (characters.length <= max) return text;
  const start = characters.slice(0, max - 1).join('');
  const space = start.lastIndexOf(' ');
  const cut = space > max / 3 ? start.slice(0, space) : start;
  return `${cut.replace(/[\s.,;:–—(-]{1,5}$/, '')}…`;
}
