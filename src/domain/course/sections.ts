import { fold } from '../knowledge/fold';
import { cleanPages, isTimedTranscript } from './material';
import type { TopicFile } from './topic';

export const MAX_LABEL = 60;
/** Every map is read when the app starts. */
export const MAX_BODY = 4000;

/** Text under one title. Each format has a reader that turns a file into a tree of these. */
export interface Section extends Content {
  readonly title: string;
  /** False when the title only repeats words of the text, so the text is complete without it. */
  readonly isWritten: boolean;
}

export interface Content {
  readonly paragraphs: readonly string[];
  /** Those of `paragraphs` that are short enough to stand on the map as well. */
  readonly points: readonly string[];
  readonly children: readonly Section[];
}

export const EMPTY: Content = { paragraphs: [], points: [], children: [] };

export function readFile(file: TopicFile): Content {
  const pages = cleanPages(file).map(toLines);
  switch (file.format) {
    case 'markdown':
      return divided(readMarkdown(pages.flat()));
    case 'pptx':
      return divided(readSlides(pages.map((lines) => lines.map(({ text }) => text))));
    case 'pdf':
    case 'text':
      return divided(isTimedTranscript(file) ? readSpeech(pages.flat()) : readPlain(pages));
  }
}

export function isEmpty({ paragraphs, children }: Content): boolean {
  return paragraphs.length === 0 && children.length === 0;
}

// Lines

interface Line {
  /** Empty when the line has no letter and no digit. */
  readonly text: string;
  readonly raw: string;
}

export const hasText = (text: string) => /[\p{L}\p{N}]/u.test(text);

function toLines(page: string): readonly Line[] {
  return page
    .replace(/\p{Surrogate}|[\u00AD\u200B-\u200D\u2060\uFEFF]/gu, '')
    .split(/\r\n?|\n/)
    .map((raw) => {
      // A tab separates the cells of a table on a slide.
      const text = raw.trim().replace(/\t+/g, ' | ').replace(/\s+/g, ' ');
      return { raw, text: hasText(text) ? text : '' };
    });
}

/** A mark of a list, which says nothing by itself. A number stays in the text. */
const BULLET = /^(?:[-*+–—•‣▪◦●○■□➢➤✓·]\s+)+/;
const NUMBERED = /^\d{1,3}[.)]\s+/;
const MAX_POINT = 120;

const isTableRow = (text: string) => text.includes(' | ');
const canBePoint = (text: string) =>
  text.length <= MAX_POINT && !isTableRow(text) && /\p{L}/u.test(text);

// Headings and text in reading order

type Block =
  /** A lower rank is a higher heading. Only the order of the ranks matters. */
  | { readonly kind: 'heading'; readonly rank: number; readonly title: string }
  | { readonly kind: 'text'; readonly text: string; readonly isPoint: boolean };

interface GrowingSection {
  readonly rank: number;
  readonly title: string;
  readonly isWritten: true;
  readonly paragraphs: string[];
  readonly points: string[];
  readonly children: GrowingSection[];
}

function nest(blocks: readonly Block[]): Content {
  const open = (title: string, rank: number): GrowingSection => ({
    rank,
    title,
    isWritten: true,
    paragraphs: [],
    points: [],
    children: [],
  });
  const root = open('', Number.NEGATIVE_INFINITY);
  let path: readonly GrowingSection[] = [root];
  for (const block of blocks) {
    if (block.kind === 'heading') {
      path = path.filter(({ rank }) => rank < block.rank);
      const section = open(block.title, block.rank);
      path.at(-1)?.children.push(section);
      path = [...path, section];
    } else {
      path.at(-1)?.paragraphs.push(block.text);
      if (block.isPoint) path.at(-1)?.points.push(block.text);
    }
  }
  return root;
}

// Markdown

const FENCE = /^\s{0,3}(?:```|~~~)/;
const TABLE_RULE = /^[\s|:-]*-[\s|:-]*$/;
/** Below the six levels of "#": a line that is bold from start to end, which many notes use. */
const BOLD_RANK = 7;

function readMarkdown(lines: readonly Line[]): Content {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let isCode = false;
  const flush = () => {
    const text = withoutMarkup(paragraph.join(' '));
    if (hasText(text)) blocks.push({ kind: 'text', text, isPoint: false });
    paragraph = [];
  };
  const pushHeading = (marked: string, rank: number) => {
    const title = withoutMarkup(marked);
    if (hasText(title)) blocks.push({ kind: 'heading', rank, title });
  };

  for (const { raw } of withoutFrontMatter(lines)) {
    if (FENCE.test(raw)) {
      flush();
      isCode = !isCode;
      continue;
    }
    if (isCode) {
      if (hasText(raw)) blocks.push({ kind: 'text', text: raw.trimEnd(), isPoint: false });
      continue;
    }
    const line = raw.trim().replace(/^(?:>\s?)+(?:\[![\w-]+\][+-]?)?\s*/, '');
    const [, marks, heading = ''] = /^(#{1,6})\s+(.*)$/.exec(line) ?? [];
    const underline = /^(?:(=)=*|--+)$/.exec(line);
    const bold = /^(?:\*\*|__)([^*_]{1,80})(?:\*\*|__):?$/.exec(line)?.[1];
    if (marks !== undefined) {
      flush();
      pushHeading(heading.replace(/\s#+$/, ''), marks.length);
    } else if (underline !== null && paragraph.length === 1) {
      const title = paragraph.join('');
      paragraph = [];
      pushHeading(title, underline[1] === undefined ? 2 : 1);
    } else if (bold !== undefined && paragraph.length === 0 && !/[.!?…,;]$/.test(bold)) {
      pushHeading(bold.replace(/:$/, ''), BOLD_RANK);
    } else if (line === '' || /^\[[^\]]{1,100}\]:\s/.test(line) || TABLE_RULE.test(line)) {
      flush();
    } else if (line.startsWith('|')) {
      flush();
      const cells = line.split('|').map((cell) => withoutMarkup(cell));
      const row = cells.filter((cell) => cell !== '').join(' | ');
      if (hasText(row)) blocks.push({ kind: 'text', text: row, isPoint: false });
    } else if (BULLET.test(line) || NUMBERED.test(line)) {
      flush();
      const item = line.replace(BULLET, '').replace(/^\[[ xX]\]\s+/, '');
      const text = withoutMarkup(item);
      // Items under another item stay in the text: two levels of points do not fit on the map.
      const isPoint = !/^(?: {2}|\t)/.test(raw) && canBePoint(text);
      if (hasText(text)) blocks.push({ kind: 'text', text, isPoint });
    } else {
      paragraph.push(line);
    }
  }
  flush();
  return nest(blocks);
}

function withoutFrontMatter(lines: readonly Line[]): readonly Line[] {
  // Two lines across the page have the text of the student between them, not fields.
  const [first, second] = lines.map(({ raw }) => raw.trim());
  if (first !== '---' || !/^[\w-]{1,40}:/.test(second ?? '')) return lines;
  const end = lines.findIndex(({ raw }, index) => index > 0 && raw.trim() === '---');
  return end === -1 ? lines : lines.slice(end + 1);
}

/** Every repetition stops at its own closing mark, so a long line takes linear time. */
function withoutMarkup(text: string): string {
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

// Slides

const CONTINUED =
  /[\s(–-]+(?:cd\.?|c\.\s?d\.|ciąg dalszy|cont\.?|cont['’]d|continued|\(?\d{1,2}(?:\s?\/\s?\d{1,2})?\))\s*\)?$/i;

/** One section per slide: the first line is its title. */
function readSlides(slides: readonly (readonly string[])[]): Content {
  const children: Section[] = [];
  for (const slide of slides) {
    const [title, ...rest] = slide.map((line) => line.replace(BULLET, '')).filter(hasText);
    if (title === undefined) continue;
    const section: Section = {
      title,
      isWritten: true,
      paragraphs: rest,
      points: rest.filter(canBePoint),
      children: [],
    };
    const last = children.at(-1);
    if (last !== undefined && slideKey(last.title) === slideKey(title)) {
      children[children.length - 1] = {
        ...last,
        paragraphs: [...last.paragraphs, ...section.paragraphs],
        points: [...last.points, ...section.points],
      };
    } else {
      children.push(section);
    }
  }
  return { ...EMPTY, children };
}

function slideKey(title: string): string {
  const start = title.slice(0, 200);
  return fold(start.replace(CONTINUED, '') || start);
}

// PDF and plain text

function readPlain(pages: readonly (readonly Line[])[]): Content {
  const inner = withoutMargins(pages.map((lines) => lines.map(({ text }) => text)));
  const paper = paperOf(inner.flat());
  const texts = inner.map((lines) => unwrap(lines, paper));
  if (isDeck(texts)) return readSlides(texts.map((page) => page.map(({ text }) => text)));
  const all = inner.flatMap((lines, index) => (index === 0 ? lines : [PAGE_BREAK, ...lines]));
  return nest(findHeadings(unwrap(all, paper)));
}

/** A sentence may go on after it, but a heading may also come right after it. */
const PAGE_BREAK = '\f';

const PAGE_NUMBER =
  /^[-–—\s]*(?:(?:strona|str\.|page|p\.|slajd|slide)\s*)?\d{1,4}(?:\s*(?:z|of|\/)\s*\d{1,4})?[-–—\s]*$/i;
const MARGIN_LINES = 2;
const MIN_REPEATS = 3;
const SHORT_FILE = 10;

/** Drops page numbers, and what most pages repeat in their first or last lines. */
function withoutMargins(pages: readonly (readonly string[])[]): readonly (readonly string[])[] {
  const keyOf = (line: string) => fold(line).replace(/\d+/g, '#');
  const marginsOf = (lines: readonly string[]) => {
    const written = lines.flatMap((line, index) => (line === '' ? [] : [index]));
    return new Set([...written.slice(0, MARGIN_LINES), ...written.slice(-MARGIN_LINES)]);
  };
  const repeats = new Map<string, number>();
  for (const lines of pages) {
    for (const key of new Set([...marginsOf(lines)].map((index) => keyOf(lines[index] ?? '')))) {
      repeats.set(key, (repeats.get(key) ?? 0) + 1);
    }
  }
  // Long books have one header on the left pages and another on the right ones. In a short file, the
  // title of a few slides in a row would look like that.
  const others = pages.length - 1;
  const enough = Math.max(MIN_REPEATS, pages.length < SHORT_FILE ? others : others / 2);
  const inner = pages.map((lines) => {
    const margins = marginsOf(lines);
    return lines.filter((line, index) => {
      if (!margins.has(index)) return true;
      return !PAGE_NUMBER.test(line) && (repeats.get(keyOf(line)) ?? 0) < enough;
    });
  });
  return inner.some((lines) => lines.some(hasText)) ? inner : pages;
}

/** How the lines of a document were broken. */
interface Paper {
  /** Characters in a full line. Null when no line was broken for lack of room. */
  readonly width: number | null;
  /** Some PDF have an empty line after every line, so an empty line does not end a paragraph. */
  readonly isSpaced: boolean;
}

const MIN_WIDTH = 45;
const MAX_WIDTH = 130;
/** Letters differ in width, so a line can be full with fewer of them. */
const FULL = 0.88;

export const endsSentence = (text: string) => /[.!?…:;]["”»)]?$/.test(text);

function paperOf(lines: readonly string[]): Paper {
  const lengths = lines.flatMap((line) => (line === '' ? [] : [line.length]));
  const width = lengths.toSorted((a, b) => a - b)[Math.floor(lengths.length * 0.9)] ?? 0;
  if (width < MIN_WIDTH || width > MAX_WIDTH) return { width: null, isSpaced: false };
  let [direct, spaced] = [0, 0];
  lines.forEach((line, index) => {
    if (line === '' || endsSentence(line)) return;
    const below = lines[index + 1];
    const next = below === '' ? lines[index + 2] : below;
    if (!next || !isFull(line, next, width)) return;
    if (below === '') spaced += 1;
    else direct += 1;
  });
  return { width, isSpaced: spaced >= 3 && spaced > direct };
}

/** Whether the first word of the next line had no room left on this one. */
function isFull(line: string, next: string, width: number): boolean {
  const space = next.indexOf(' ');
  return line.length + 1 + (space === -1 ? next.length : space) >= width * FULL;
}

interface Paragraph {
  readonly text: string;
  readonly isBullet: boolean;
  /** Whether something other than a line break sets it apart from the text before it. */
  readonly isApart: boolean;
}

/** Joins the lines of a paragraph again. */
function unwrap(lines: readonly string[], { width, isSpaced }: Paper): readonly Paragraph[] {
  const paragraphs: Paragraph[] = [];
  let parts: string[] = [];
  let start = { isBullet: false, isApart: true };
  let isGap = true;
  let isPageStart = true;
  const flush = () => {
    const text = parts.join('').replace(BULLET, '');
    if (hasText(text)) paragraphs.push({ text, ...start });
    parts = [];
  };
  let last = '';
  lines.forEach((line, index) => {
    if (line === '' || line === PAGE_BREAK) {
      isGap ||= line === '' && !isSpaced;
      isPageStart ||= line === PAGE_BREAK;
      return;
    }
    const isWrapped = !isGap && width !== null && last !== '' && isFull(last, line, width);
    const isEnded = endsSentence(last);
    const isMarked = BULLET.test(line) || markOf(line) !== null;
    // The last line before a heading can be full too, and then only the heading shows the break.
    const next = lines.slice(index + 1, index + 4).find(hasText) ?? '';
    const isShort = width !== null && !isFull(line, next, width) && !/^\p{Ll}/u.test(line);
    const isNew = isEnded && (isMarked || isShort || last.endsWith(':'));
    if (isWrapped && !isNew) {
      const isSplitWord = /\p{L}-$/u.test(last) && /^\p{Ll}/u.test(line);
      if (isSplitWord) parts.push(`${parts.pop() ?? ''}`.slice(0, -1), line);
      else parts.push(' ', line);
    } else {
      flush();
      start = { isBullet: BULLET.test(line), isApart: isGap || isPageStart || isEnded };
      parts = [line];
    }
    last = line;
    isGap = false;
    isPageStart = false;
  });
  flush();
  return paragraphs;
}

const DECK_PAGES = 3;
const DECK_PAGE_CHARACTERS = 800;

/** Slides saved as a PDF: little text on a page, and a title on top of most of them. */
function isDeck(pages: readonly (readonly Paragraph[])[]): boolean {
  const written = pages.filter((page) => page.length > 0);
  if (written.length < DECK_PAGES) return false;
  const sizes = written.map((page) => page.reduce((sum, { text }) => sum + text.length, 0));
  const middle = sizes.toSorted((a, b) => a - b)[Math.floor(sizes.length / 2)] ?? 0;
  const titled = written.filter(([first]) => first !== undefined && looksLikeTitle(first.text));
  return middle <= DECK_PAGE_CHARACTERS && titled.length >= written.length * 0.7;
}

const NUMBER = '(?:\\d{1,3}|[IVXLC]{1,7}|[A-Z])';
const MARKS: readonly { readonly rank: number; readonly pattern: RegExp }[] = [
  { rank: 0, pattern: new RegExp(`^(?:[Cc]zęść|CZĘŚĆ|[Dd]ział|DZIAŁ|[Pp]art|PART) ${NUMBER}\\b`) },
  {
    rank: 1,
    pattern: new RegExp(
      `^(?:Rozdział|ROZDZIAŁ|Chapter|CHAPTER|Wykład|WYKŁAD|Lecture|LECTURE|Moduł|Module|Temat|TEMAT|Unit|UNIT|Zajęcia|Lekcja|Sekcja|Section) ${NUMBER}\\b`,
    ),
  },
  { rank: 2, pattern: /^(?:§|Art\.) ?\d{1,4}[a-z]?(?!\d)/ },
];
/** A chapter with nothing but its number. */
const CHAPTER_NUMBER = /^\p{L}{4,8} (?:\d{1,3}|[IVXLC]{1,7}|[A-Z])\.?$/u;
const DECIMAL = /^(\d{1,2}(?:\.\d{1,2}){0,3})\.? (?=["„(]?\p{Lu})/u;
const DECIMAL_RANK = 3;
const PLAIN_RANK = 9;
const CONTENTS_LINE = /(?:\. ?){4,}\d{0,4}$/;
const UNNUMBERED = new Set([
  ...['wstep', 'wprowadzenie', 'podsumowanie', 'zakonczenie', 'wnioski', 'streszczenie'],
  ...['bibliografia', 'literatura', 'abstract', 'introduction', 'summary', 'conclusion'],
  ...['conclusions', 'references', 'bibliography', 'further reading'],
]);
const MAX_HEADING = 100;
const MAX_TITLE = 80;

/** The rank of a line that starts like a numbered heading: "Rozdział 3", "§ 4", "1.2 Popyt". */
function markOf(text: string): number | null {
  for (const { rank, pattern } of MARKS) {
    const [mark] = pattern.exec(text) ?? [];
    // "Rozdział 3 opisuje" is a sentence.
    if (mark !== undefined && !/^ \p{Ll}/u.test(text.slice(mark.length))) return rank;
  }
  const [, number] = DECIMAL.exec(text) ?? [];
  return number === undefined ? null : DECIMAL_RANK + number.split('.').length;
}

function looksLikeTitle(text: string): boolean {
  return (
    text.length <= MAX_TITLE &&
    /^["„(]?[\p{Lu}\p{Lo}\p{N}]/u.test(text) &&
    /[\p{L}]{3}|\p{Lo}/u.test(text) &&
    !isTableRow(text) &&
    !/[.,;:!?…]$/.test(text)
  );
}

/** In an act, the name of a chapter stands below its number. */
function joinChapterNames(paragraphs: readonly Paragraph[]): readonly Paragraph[] {
  const joined: Paragraph[] = [];
  for (const paragraph of paragraphs) {
    const last = joined.at(-1);
    const isName = markOf(paragraph.text) === null && looksLikeTitle(paragraph.text);
    if (last !== undefined && isName && last.isApart && CHAPTER_NUMBER.test(last.text)) {
      joined[joined.length - 1] = { ...last, text: `${last.text} ${paragraph.text}` };
    } else {
      joined.push(paragraph);
    }
  }
  return joined;
}

function findHeadings(all: readonly Paragraph[]): readonly Block[] {
  const paragraphs = joinChapterNames(
    all.filter(({ text }) => !CONTENTS_LINE.test(text.slice(-200))),
  );
  const numbered = rankNumbered(paragraphs);
  const ranks = numbered.filter((rank) => rank !== null);
  const top = Math.min(PLAIN_RANK, ...ranks);
  const isNumbered = ranks.filter((rank) => rank >= DECIMAL_RANK).length > 1;
  const plain = isNumbered ? [] : findTitles(paragraphs);
  return paragraphs.map(({ text, isBullet }, index): Block => {
    const isKnown = !isBullet && UNNUMBERED.has(fold(text));
    const rank = numbered[index] ?? (isKnown ? top : plain[index] ? PLAIN_RANK : null);
    if (rank !== null) return { kind: 'heading', rank, title: text };
    // An item that lost its bullet in a PDF still starts with a small letter or has no full stop.
    const isItem = isBullet || NUMBERED.test(text) || /^\p{Ll}/u.test(text) || !endsSentence(text);
    return { kind: 'text', text, isPoint: isItem && canBePoint(text) };
  });
}

/** The rank of every numbered heading, and null for everything else. */
function rankNumbered(paragraphs: readonly Paragraph[]): readonly (number | null)[] {
  const marks = paragraphs.map(({ text, isBullet }) => (isBullet ? null : markOf(text)));
  // A table of contents has every heading once more, before the real one.
  const lastPlace = new Map(paragraphs.map(({ text }, index) => [text, index]));
  const ranks: (number | null)[] = [];
  paragraphs.forEach(({ text, isApart }, index) => {
    const rank = marks[index] ?? null;
    const isBelowHeading = typeof ranks[index - 1] === 'number';
    // Numbers one right after another are a list. Only chapters and sections of an act may be empty.
    const isListed =
      isNextNumber(text, paragraphs[index - 1]?.text ?? '') ||
      isNextNumber(paragraphs[index + 1]?.text ?? '', text);
    const isHeading =
      rank !== null &&
      (isApart || isBelowHeading) &&
      lastPlace.get(text) === index &&
      (rank < DECIMAL_RANK || !(isListed || text.length > MAX_HEADING || /[.,;:]$/.test(text)));
    ranks.push(isHeading ? rank : null);
  });
  return ranks.filter((rank) => rank !== null).length > 1 ? ranks : ranks.map(() => null);
}

/** "1.3" comes after "1.2". */
function isNextNumber(text: string, before: string): boolean {
  const [previous, next] = [before, text].map((item) => DECIMAL.exec(item)?.[1]?.split('.'));
  if (previous === undefined || previous.length !== next?.length) return false;
  const last = previous.length - 1;
  return previous.every(
    (part, index) => Number(next[index]) - Number(part) === (index === last ? 1 : 0),
  );
}

/** Short lines without a full stop that have text below them. */
function findTitles(paragraphs: readonly Paragraph[]): readonly boolean[] {
  const isTitle = paragraphs.map(
    ({ text, isBullet, isApart }) => isApart && !isBullet && looksLikeTitle(text),
  );
  // Nothing follows the last ones.
  for (let index = isTitle.length - 1; isTitle[index]; index -= 1) isTitle[index] = false;
  // Several at the start are the title page.
  for (let index = 0; isTitle[index] && isTitle[index + 1]; index += 1) isTitle[index] = false;
  const count = isTitle.filter(Boolean).length;
  return count * 2 > paragraphs.length ? isTitle.map(() => false) : isTitle;
}

/** The lines of subtitles as one text. */
function readSpeech(lines: readonly Line[]): Content {
  const text = lines.map((line) => line.text.replace(BULLET, '')).filter(hasText);
  return { ...EMPTY, paragraphs: text.length === 0 ? [] : [text.join(' ')] };
}

// Long text without headings

/** A part of a file with no headings at all, and how many of them there may be. */
const PART = 500;
const MAX_PARTS = 8;
/** With eight parts above them, six is the most that fits in `MAX_NODES`. */
const MAX_SUBPARTS = 6;
const MIN_PIECE = 250;
const MAX_PIECE = 700;

function divided(content: Content): Content {
  return content.children.length > 0
    ? { ...content, children: content.children.map(withParts) }
    : { ...content, ...inParts(content, PART, MAX_PARTS) };
}

function withParts(section: Section): Section {
  return section.children.length > 0
    ? { ...section, children: section.children.map(withParts) }
    : { ...section, ...inParts(section, MAX_BODY, MAX_SUBPARTS) };
}

/** Cuts a text into parts of similar size, each named by words of its own. */
function inParts(content: Content, size: number, most: number): Content {
  const total = lengthOf(content.paragraphs);
  const count = Math.min(most, Math.ceil(total / size));
  if (count < 2) return content;
  const groups: string[][] = Array.from({ length: count }, () => []);
  let before = 0;
  const pieceSize = Math.min(MAX_PIECE, Math.max(MIN_PIECE, Math.floor(total / count / 2)));
  for (const piece of content.paragraphs.flatMap((text) => toPieces(text, pieceSize))) {
    const place = Math.floor(((before + piece.length / 2) / total) * count);
    groups[Math.min(place, count - 1)]?.push(piece);
    before += piece.length;
  }
  const filled = groups.filter((pieces) => pieces.length > 0);
  if (filled.length < 2) return content;
  const names = namesOf(filled);
  const points = new Set(content.points);
  const children = filled.map((paragraphs, index) =>
    withParts({
      title: names[index] ?? '',
      isWritten: false,
      paragraphs,
      points: paragraphs.filter((text) => points.has(text)),
      children: [],
    }),
  );
  return { ...EMPTY, children };
}

function lengthOf(texts: readonly string[]): number {
  return texts.reduce((sum, { length }) => sum + length, 0);
}

/** Whole sentences, a few at a time. */
function toPieces(paragraph: string, max: number): readonly string[] {
  const pieces: string[] = [];
  let rest = paragraph;
  while (rest.length > max) {
    const end = cutPlace(rest, max);
    pieces.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  return [...pieces, rest].filter(hasText);
}

interface Word {
  readonly text: string;
  /** Polish words change their endings, and the start is enough to tell them apart. */
  readonly stem: string;
  readonly isKeyword: boolean;
}

interface Phrase {
  readonly words: readonly Word[];
  /** Whether it starts where the author started, and not in the middle of a thought. */
  readonly isOpening: boolean;
}

const STEM = 6;
const PHRASE_WORDS = 6;
const OPENING_BONUS = 1.3;
/** Words that say nothing about a topic, by their stems. */
const FILLER = new Set(
  (
    'albo bardzo beda bedzie byla bylo chcial chodzi czyli daje dlateg dobrze dzien dzisia gdyz gdzie ' +
    'jakby jako jednak jego jest jeszcz jezeli jesli kiedy koniec ktora ktore ktoreg ktorej ' +
    'ktory ktoryc lecz mamy moga moze mozemy mozna musimy naprzy nawet nich niech oczywi oraz ostatn panstw ' +
    'poniew potem powiem powied prosze przed przejd przez przykl pytani rownie rozumi sobie ' +
    'spojrz taka taki takie tego temu teraz troche tutaj tych tylko wiec wlasci wszyst ' +
    'wtedy zaczni zajmie zatem zawsze znaczy zobacz ' +
    'about actual after also becaus been before being could does exampl from going have here ' +
    'into just know like mean means more most okay other really right should some someth start ' +
    'than that their them then there these they thing things think this those today very well ' +
    'were what when where wherea which will with would your'
  ).split(' '),
);

/** A noun after one of these is not right without it: "w błonie". */
const SMALL = new Set(
  'w we z ze na do od po pod nad przy dla bez o u in on at of for by'.split(' '),
);

/** For every group, the phrase whose words are frequent in it and rare in the others. */
function namesOf(groups: readonly (readonly string[])[]): readonly string[] {
  const known = new Map<string, Word>();
  const sentences = groups.map((texts) => texts.flatMap((text) => wordsBetweenMarks(text, known)));
  const counts = sentences.map((ofGroup) => {
    const count = new Map<string, number>();
    for (const { stem, isKeyword } of ofGroup.flat()) {
      if (isKeyword) count.set(stem, (count.get(stem) ?? 0) + 1);
    }
    return count;
  });
  const spread = new Map<string, number>();
  for (const stem of counts.flatMap((count) => [...count.keys()])) {
    spread.set(stem, (spread.get(stem) ?? 0) + 1);
  }
  const taken = new Set<string>();
  return groups.map((texts, index) => {
    const weigh = (stem: string) =>
      Math.log2(1 + (counts[index]?.get(stem) ?? 0)) *
      Math.log2(1 + groups.length / (spread.get(stem) ?? 1));
    let best = { name: '', score: 0 };
    for (const { words, isOpening } of (sentences[index] ?? []).flatMap(phrasesOf)) {
      const stems = new Set(words.flatMap(({ stem, isKeyword }) => (isKeyword ? [stem] : [])));
      const sum = [...stems].reduce((total, stem) => total + weigh(stem), 0);
      const score = (sum / (words.length + 2)) * (isOpening ? OPENING_BONUS : 1);
      if (score <= best.score) continue;
      const name = words.map(({ text }) => text).join(' ');
      if (!taken.has(fold(name))) best = { name, score };
    }
    const name = best.name || shorten(texts[0] ?? '', MAX_LABEL);
    taken.add(fold(name));
    return name.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
  });
}

function wordsBetweenMarks(text: string, known: Map<string, Word>): readonly (readonly Word[])[] {
  return text.split(/[.,;:!?…()[\]"„”«»|]+/).map((part) =>
    part
      .split(' ')
      .filter((word) => hasText(word) && word.length <= MAX_LABEL)
      .map((word) => {
        const seen = known.get(word) ?? toWord(word);
        known.set(word, seen);
        return seen;
      }),
  );
}

function toWord(text: string): Word {
  const letters = fold(text).replace(/[^\p{L}]/gu, '');
  const stem = letters.slice(0, STEM);
  const isAcronym = /^\p{Lu}{2,}\d*$/u.test(text);
  return { text, stem, isKeyword: isAcronym || (letters.length > 3 && !FILLER.has(stem)) };
}

/** Every few words in a row, without the small words at both ends. */
function phrasesOf(words: readonly Word[]): readonly Phrase[] {
  const opening = words.findIndex(({ isKeyword }) => isKeyword);
  const starts = Math.max(1, words.length - PHRASE_WORDS + 1);
  return Array.from({ length: starts }, (_, start) => {
    const window = words.slice(start, start + PHRASE_WORDS);
    const first = window.findIndex(({ isKeyword }) => isKeyword);
    const last = window.findLastIndex(({ isKeyword }) => isKeyword);
    const before = words[start + first - 1];
    const small = before !== undefined && SMALL.has(before.stem) ? [before] : [];
    return {
      words: first === -1 ? [] : [...small, ...window.slice(first, last + 1)],
      isOpening: start + first === opening,
    };
  }).filter((phrase) => phrase.words.length > 1);
}

// Cutting text

/** The abbreviations after which a sentence goes on, also before a capital letter or a number. */
const ABBREVIATIONS = new Set([
  ...['np', 'm.in', 'tzn', 'tj', 'tzw', 'prof', 'dr', 'hab', 'mgr', 'inż', 'art', 'ust', 'pkt'],
  ...['nr', 'ul', 'św', 'im', 'red', 'str', 'por', 'zob', 'rys', 'tab', 'ok', 'al'],
  ...['e.g', 'i.e', 'vs', 'fig', 'eq', 'no', 'mr', 'mrs', 'ms', 'cf', 'ch', 'sec', 'p', 'pp'],
]);
const SENTENCE_END = /[.!?…]["”»)]?(?=\s+["„«(]?[\p{Lu}\p{N}]|$)/gu;

/** The places right after each sentence. */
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
