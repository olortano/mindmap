import { fold } from '../knowledge/fold';
import { BULLET, NUMBERED } from './device-markdown';
import type { MaterialPart, Place } from './place';
import { type Block, endsSentence, hasText, isSplitWord, joinLines } from './sections';

/** Letters differ in width, so a line can be full with fewer of them. */
const FULL = 0.88;

const clean = (raw: string) => {
  const text = raw.trim().replace(/\s+/g, ' ');
  return hasText(text) ? text : '';
};

/** Whether the first word of the next line had no room left on this one. */
function isFull(line: string, next: string, width: number): boolean {
  const space = next.indexOf(' ');
  return line.length + 1 + (space === -1 ? next.length : space) >= width * FULL;
}

/** The marks of a list in a document, where "a." could also start a sentence. */
function markOfItem(text: string): { readonly mark: string; readonly text: string } | null {
  const [bullet] = BULLET.exec(text) ?? [];
  // A dash under a list often ends its sentence, so it stays as the author wrote it.
  if (bullet !== undefined) {
    return { mark: /^[–—-]/.test(bullet) ? '–' : '•', text: text.slice(bullet.length) };
  }
  const [number] = NUMBERED.exec(text) ?? [];
  return number === undefined ? null : { mark: number.trim(), text: text.slice(number.length) };
}

const isCapitals = (text: string) => /\p{Lu}{2}/u.test(text) && !/\p{Ll}/u.test(text);

/** A line cannot end with one of these, so the text goes on in the next one. */
const UNFINISHED =
  /(?:^|\s)(?:[aiouwz]|oraz|lub|na|do|od|dla|przez|przy|pod|and|or|of|the|in|to|for|with|np\.|m\.in\.|tzw\.|e\.g\.|[–&/+,-])$/iu;
/** No line of its own starts with one of these. */
const CONJUNCTION = /^(?:i|oraz|lub|albo|and|or|of|[·&/])\s/;
const MIN_WIDTH_OF_BOX = 28;

/**
 * A page of a presentation. Its text stands in boxes of different width, and each of them breaks its
 * lines in its own way.
 */
export function readSlidePage({ place, text }: MaterialPart): readonly Block[] {
  const places = [place];
  const blocks: Block[] = [];
  for (const box of boxesOf(text)) {
    const width = Math.max(...box.map(({ length }) => length));
    let current = '';
    let last = '';
    let isApart = true;
    /** Between brackets, or in an item, a semicolon ends neither the sentence nor the item. */
    const isInside = (index: number) => {
      const isSmall = /^[\p{Ll}\d]/u.test(box[index] ?? '');
      if (isSmall && /[;:]$/.test(last) && markOfItem(current) !== null) return true;
      const isOpen = current.lastIndexOf('(') > current.lastIndexOf(')');
      return isOpen && box.slice(index, index + 3).some((line) => /^[^(]*\)/.test(line));
    };
    const flush = () => {
      if (!hasText(current)) return;
      const item = markOfItem(current);
      blocks.push(
        item !== null && hasText(item.text)
          ? { kind: 'item', ...item, level: 0, places }
          : { kind: 'line', text: current, isApart, places },
      );
      isApart = false;
    };
    box.forEach((line, index) => {
      const isRest = markOfItem(line) === null && (goesOn(last, line, width) || isInside(index));
      if (last !== '' && (isRest || isAfterDash(box, index))) {
        current = joinLines(current, line);
      } else {
        flush();
        current = line;
      }
      last = line;
    });
    flush();
  }
  return blocks;
}

function goesOn(line: string, next: string, width: number): boolean {
  if (isSplitWord(line, next)) return true;
  if (line.endsWith(':')) return false;
  if (line.endsWith(';')) return isFull(line, next, width) && /^\p{Ll}/u.test(next);
  if (UNFINISHED.test(line)) return true;
  if (endsSentence(line)) return width >= 45 && isFull(line, next, width);
  if (line.endsWith(',') || CONJUNCTION.test(next)) return true;
  if (isCapitals(line) && isCapitals(next)) return true;
  const isSmall = /^[\p{Ll}(]/u.test(next);
  return isFull(line, next, width) && (isSmall || width >= MIN_WIDTH_OF_BOX);
}

/** A single line that starts with a dash is not a list, but the rest of the sentence above it. */
function isAfterDash(box: readonly string[], index: number): boolean {
  const [above = '', line = '', below = ''] = [box[index - 1], box[index], box[index + 1]];
  const isMarked = markOfItem(above) !== null || markOfItem(below) !== null;
  return /^[–—-]\s+\p{Ll}/u.test(line) && !isMarked && !endsSentence(above);
}

/** An empty line ends a box, and so does a line that starts with a space. */
function boxesOf(text: string): readonly (readonly string[])[] {
  const boxes: string[][] = [];
  let isOpen = false;
  for (const raw of text.split('\n')) {
    const line = clean(raw);
    if (line === '') {
      isOpen = isOpen && raw.trim() !== '';
      continue;
    }
    const box = boxes.at(-1);
    const isRest = /^\p{Ll}/u.test(line) && UNFINISHED.test(box?.at(-1) ?? '');
    if (box !== undefined && isOpen && (isRest || !/^\s/.test(raw))) box.push(line);
    else boxes.push([line]);
    isOpen = true;
  }
  return boxes;
}

/** A slide of a PPTX: every line is a paragraph, and a table has a tab between its cells. */
export function readSlideText({ place, text }: MaterialPart): readonly Block[] {
  const places = [place];
  const blocks: Block[] = [];
  let rows: (readonly string[])[] = [];
  let isApart = true;
  const flush = () => {
    if (rows.length > 0) blocks.push({ kind: 'table', rows, places });
    rows = [];
  };
  for (const raw of text.split('\n')) {
    const cells = raw.trim().split(/\t/).map(clean);
    if (cells.length > 1 && cells.some(hasText)) {
      rows.push(cells);
      continue;
    }
    flush();
    const [line = ''] = cells;
    if (line === '') {
      isApart = true;
      continue;
    }
    const item = markOfItem(line);
    if (item !== null && hasText(item.text))
      blocks.push({ kind: 'item', ...item, level: 0, places });
    else blocks.push({ kind: 'line', text: line, isApart, places });
    isApart = false;
  }
  flush();
  return blocks;
}

const DECK_PAGES = 3;
/** A page of a document has about twice as many. */
const DECK_PAGE_CHARACTERS = 1200;

/** Slides saved as a PDF have little text on a page, and a sentence does not go on in the next one. */
export function isDeck(parts: readonly MaterialPart[]): boolean {
  const written = parts.map(({ text }) => text.trim()).filter(hasText);
  const sizes = written.map(({ length }) => length).toSorted((a, b) => a - b);
  const middle = sizes[Math.floor(sizes.length / 2)] ?? 0;
  const continued = written.filter((text, index) => {
    const above = written[index - 1];
    return above !== undefined && !endsSentence(above) && /^\p{Ll}/u.test(text);
  });
  const isShort = written.length >= DECK_PAGES && middle <= DECK_PAGE_CHARACTERS;
  return isShort && continued.length * 4 < written.length;
}

/** The text of a document. Its paragraphs go on across lines and pages. */
export function readDocument(parts: readonly MaterialPart[]): readonly Block[] {
  const lines = parts.flatMap(({ place, text }, index) => [
    ...(index === 0 ? [] : [{ text: PAGE_BREAK, place }]),
    ...text.split('\n').map((raw) => ({ text: clean(raw), place })),
  ]);
  return findHeadings(unwrap(lines, paperOf(lines.map(({ text }) => text))));
}

interface PlacedLine {
  readonly text: string;
  readonly place: Place;
}

/** A sentence may go on after it, but a heading may also come right after it. */
const PAGE_BREAK = '\f';

/** How the lines of a document were broken. */
interface Paper {
  /** Characters in a full line. Null when no line was broken for lack of room. */
  readonly width: number | null;
  /** Some PDF have an empty line after every line, so an empty line does not end a paragraph. */
  readonly isSpaced: boolean;
}

const MIN_WIDTH = 45;
const MAX_WIDTH = 130;

function paperOf(lines: readonly string[]): Paper {
  const lengths = lines.flatMap((line) => (hasText(line) ? [line.length] : []));
  const width = lengths.toSorted((a, b) => a - b)[Math.floor(lengths.length * 0.9)] ?? 0;
  if (width < MIN_WIDTH || width > MAX_WIDTH) return { width: null, isSpaced: false };
  let [direct, spaced] = [0, 0];
  lines.forEach((line, index) => {
    if (!hasText(line) || endsSentence(line)) return;
    const below = lines[index + 1];
    const next = below === '' ? lines[index + 2] : below;
    if (!next || !isFull(line, next, width)) return;
    if (below === '') spaced += 1;
    else direct += 1;
  });
  return { width, isSpaced: spaced >= 3 && spaced > direct };
}

interface Paragraph {
  readonly text: string;
  readonly places: readonly Place[];
  readonly isBullet: boolean;
  /** Whether something other than a line break sets it apart from the text before it. */
  readonly isApart: boolean;
}

function unwrap(lines: readonly PlacedLine[], { width, isSpaced }: Paper): readonly Paragraph[] {
  const paragraphs: Paragraph[] = [];
  let text = '';
  let places: Place[] = [];
  let start = { isBullet: false, isApart: true };
  let isGap = true;
  let isPageStart = true;
  const flush = () => {
    if (hasText(text)) paragraphs.push({ text, places, ...start });
  };
  let last = '';
  lines.forEach(({ text: line, place }, index) => {
    if (line === '' || line === PAGE_BREAK) {
      isGap ||= line === '' && !isSpaced;
      isPageStart ||= line === PAGE_BREAK;
      return;
    }
    const isFilled = width !== null && last !== '' && isFull(last, line, width);
    const isWrapped = !isGap && (isFilled || isSplitWord(last, line));
    const isEnded = endsSentence(last);
    const isMarked = markOfItem(line) !== null || markOf(line) !== null;
    // The last line before a heading can be full too, and then only the heading shows the break.
    const next = lines.slice(index + 1, index + 4).find(({ text }) => hasText(text))?.text ?? '';
    const isShort = width !== null && !isFull(line, next, width) && !/^\p{Ll}/u.test(line);
    const isNew = (isEnded && (isMarked || isShort || last.endsWith(':'))) || BULLET.test(line);
    if (isWrapped && !isNew) {
      text = joinLines(text, line);
      if (places.at(-1) !== place) places.push(place);
    } else {
      flush();
      start = { isBullet: BULLET.test(line), isApart: isGap || isPageStart || isEnded };
      text = line;
      places = [place];
    }
    last = line;
    isGap = false;
    isPageStart = false;
  });
  flush();
  return paragraphs;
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
    !/[.,;:!?…]$/.test(text)
  );
}

/** In an act, the name of a chapter stands below its number. */
function joinChapterNames(paragraphs: readonly Paragraph[]): readonly Paragraph[] {
  const result: Paragraph[] = [];
  for (const paragraph of paragraphs) {
    const last = result.at(-1);
    const isName = markOf(paragraph.text) === null && looksLikeTitle(paragraph.text);
    if (last !== undefined && isName && last.isApart && CHAPTER_NUMBER.test(last.text)) {
      result[result.length - 1] = { ...last, text: `${last.text} ${paragraph.text}` };
    } else {
      result.push(paragraph);
    }
  }
  return result;
}

function findHeadings(all: readonly Paragraph[]): readonly Block[] {
  const isContents = ({ text }: Paragraph) => CONTENTS_LINE.test(text.slice(-200));
  const paragraphs = joinChapterNames(all.filter((paragraph) => !isContents(paragraph)));
  const numbered = belowDecimals(rankNumbered(paragraphs), paragraphs);
  const ranks = numbered.filter((rank) => rank !== null);
  const top = Math.min(PLAIN_RANK, ...ranks);
  const isNumbered = ranks.filter((rank) => rank >= DECIMAL_RANK).length > 1;
  const plain = isNumbered ? [] : findTitles(paragraphs);
  const contents = all.filter(isContents).map(({ text, places }): Block => {
    const entry = text.replace(/(?:\. ?){4,}/, ' … ');
    return { kind: 'line', text: entry, isApart: false, places };
  });
  const blocks = paragraphs.map(({ text, isBullet, isApart, places }, index): Block => {
    const isKnown = !isBullet && UNNUMBERED.has(fold(text));
    const rank = numbered[index] ?? (isKnown ? top : plain[index] ? PLAIN_RANK : null);
    if (rank !== null) return { kind: 'heading', rank, text, places };
    const item = markOfItem(text);
    return item === null
      ? { kind: 'line', text, isApart, places }
      : { kind: 'item', ...item, level: 0, places };
  });
  return [...contents, ...blocks];
}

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

/** "1. Rentowność sprzedaży" under "5.1 Analiza rentowności" starts to count again, below it. */
function belowDecimals(
  ranks: readonly (number | null)[],
  paragraphs: readonly Paragraph[],
): readonly (number | null)[] {
  /** The last number of the count below a section. */
  let inner: number | null = null;
  return ranks.map((rank, index) => {
    if (rank === null || rank < DECIMAL_RANK) return rank;
    const number = Number.parseInt(paragraphs[index]?.text ?? '', 10);
    if (rank === DECIMAL_RANK + 1 && inner !== null && number === inner + 1) {
      inner = number;
      return PLAIN_RANK;
    }
    inner = rank > DECIMAL_RANK + 1 && number > 1 ? 0 : null;
    return rank;
  });
}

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
