import { hasText, sentenceEnds, withoutMarkup } from '../course/sections';

/** A piece of a text. `text` is what a student reads, without bullets, markup and slide references. */
export interface Span {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

export interface Line extends Span {
  readonly isItem: boolean;
  /** Lines without a blank one between them share it. */
  readonly paragraph: number;
}

/** "(slajdy 5–7)", "(s. 15)", "(slide 4)", also with the name of a page behind it. */
const REFERENCE =
  /\((?:slajd|slajdy|slajdów|str\.|strona|strony|slide|slides|page|pages|pp?\.|s\.)\s[^()\n]*(?:\([^()\n]*\)[^()\n]*)*\)/giu;
/** Where a recording says the next sentence: "2:13 Na koniec". */
const TIMESTAMP =
  /(?<=^[ \t]*|[.!?…][ \t]+)\d{1,2}:\d{2}(?::\d{2})?[ \t]+(?=["„]?\p{Lu}\p{L}*[ ,])/gmu;
const LINK =
  /(?:the origin of the picture:?|źródło:?|source:?|zob\.|see)?\s*(?:https?:\/\/|www\.)[^\s<>()]+/giu;
/** "(notatki.pdf, s. 1)" */
const FILE = /_?\([^()\n]*\.(?:pdf|docx?|pptx?|xlsx?|md|txt)(?!\p{L})[^()\n]*\)_?/giu;
const NOISE: readonly RegExp[] = [REFERENCE, TIMESTAMP, LINK, FILE];

/** A bullet, the number of an item, or the marks of a heading and a quotation. */
const MARK = /^\s*(?:(?:[•·▪◦‣●○■□➢➤✓✔→*#>|–—-]+|\(?\d{1,2}[.)]|[a-z]\))\s+)+/u;
/** A line about where the text comes from, or with the name of a file. */
const SOURCE =
  /^\W*(?:źródł[oa]|sources?|bibliografia|references|plik|file|notatki\]|opracowanie własne|\(opracowanie)(?!\p{L})|\bdoi\b|\.(?:pdf|docx?|pptx?|ppsx|xlsx?|epub|brf|html?|md|txt|jpe?g|png|mp4)(?!\p{L})/iu;
/** "Kowalski, J., Nowak, A. (2020)": a book on a list. */
const BOOK = /\p{Lu}\p{Ll}+,? (?:\p{Lu}\. ?)+.*(?<!\d)(?:19|20)\d{2}(?!\d)/su;

/** The lines that say something, with those that a page broke in the middle put together again. */
export function linesOf(source: string): readonly Line[] {
  const text = withoutNoise(source);
  const lines: Line[] = [];
  let paragraph = 0;
  for (const { 0: raw, index } of text.matchAll(/[^\n]+/g)) {
    if (/\n\s*\n\s*$/.test(text.slice(0, index))) paragraph += 1;
    const mark = MARK.exec(raw)?.[0] ?? '';
    const span = spanOf(text, index + mark.length, index + raw.length);
    if (!hasText(span.text) || SOURCE.test(raw) || BOOK.test(raw)) continue;
    const last = lines.at(-1);
    const line = { ...span, isItem: mark !== '', paragraph };
    if (last !== undefined && goesOn(last, line)) {
      lines[lines.length - 1] = { ...last, ...spanOf(text, last.start, line.end), paragraph };
    } else {
      lines.push(line);
    }
  }
  return lines;
}

/**
 * A file loses its links and addresses on the way into the app. This takes out what they leave behind,
 * "(tel. 4444, e-mail )" and "a szkodę mailem na .", so the rest of the sentence can be asked about.
 */
export function withoutHoles(text: string): string {
  return text
    .replace(/,\s\p{L}+\.?:?\s+(?=\))/gu, '')
    .replace(/\s?\(\s*\)/g, '')
    .replace(/,\s(?:a|i|oraz)\s[^,.;()\n]{3,80}\s(?:na|pod|przez)\s+(?=\.)/giu, '')
    .replace(/,\s(?:spoza|z)\s\p{L}+\s+(?=\.)/giu, '')
    .replace(/(?<=\p{L}|\d)\s+(?=\.(?:\s|$))/gu, '');
}

/** A model asks how to report a damage, and the answer can only say "to the address meant for it". */
export const withoutLostAddresses = (text: string): string =>
  text
    .split(/((?<=[.!?])[ \t]+(?=\p{Lu})|\n+)/u)
    .filter((part, index, parts) => !(LOST_ADDRESS.test(part) && isEnd(parts[index + 1])))
    .join('');
const LOST_ADDRESS = /(?<!\p{L})(?:adres(?:em)?|address):[\s.,]*$/iu;
const isEnd = (gap: string | undefined) => gap !== '\n';

/** The same length, so that every position still fits the material. */
export function withoutNoise(text: string): string {
  return NOISE.reduce(
    (rest, pattern) => rest.replace(pattern, (found) => found.replace(/[^\n]/g, ' ')),
    text,
  );
}

export function spanOf(text: string, from: number, to: number): Span {
  const raw = text.slice(from, to);
  const start = from + raw.length - raw.trimStart().length;
  return { start, end: from + raw.trimEnd().length, text: withoutMarkup(raw) };
}

/** A shorter line that ends without a mark is an item of a list more often than half a sentence. */
const MIN_BROKEN = 45;

function goesOn(line: Line, next: Line): boolean {
  if (next.isItem || isRow(line) || isRow(next)) return false;
  if (/^[,;)]/.test(next.text) || !isBalanced(line.text)) return true;
  if (!/^\p{Ll}/u.test(next.text) || /[.:;!?]$/.test(line.text)) return false;
  // A heading stands apart from the text below it.
  if (line.paragraph !== next.paragraph && !/[,–—-]$|\s\p{Ll}{1,3}$/u.test(line.text)) return false;
  return (
    line.text.length >= MIN_BROKEN ||
    / (?:\p{Ll}|na|do|od|ze|dla|oraz|the|of|and)$/u.test(line.text)
  );
}

export const isRow = ({ text }: Span) => text.includes(' | ');

export const isBalanced = (text: string) => text.split('(').length === text.split(')').length;

/** What is in brackets does not count when a sentence is cut. The positions stay the same. */
export function withoutBrackets(text: string): string {
  return text.replace(/\([^()]*\)/g, (found) => `(${'_'.repeat(found.length - 2)})`);
}

/** "Biuro ds. Studentów", "pok. 126": the sentence goes on. */
const SHORTENED = /(?<!\p{L})(?:ds|pok|godz|tel|poz|maks|max|min|lit|dz|wewn|zewn)\.$/iu;

/** The sentences of a place in `text`, and the parts of a sentence between semicolons. */
export function sentencesOf(text: string, { start, end }: Omit<Span, 'text'>): readonly Span[] {
  const bare = withoutBrackets(text.slice(start, end));
  const semicolons = [...bare.matchAll(/;(?=\s)/g)].map(({ index }) => index + 1);
  const marks = sentenceEnds(bare).filter((at) => !SHORTENED.test(bare.slice(0, at)));
  const ends = [...marks, ...semicolons, bare.length].sort((a, b) => a - b);
  return ends
    .map((to, index) => spanOf(text, start + (ends[index - 1] ?? 0), start + to))
    .filter((span) => hasText(span.text));
}
