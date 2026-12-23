import { fold } from '../knowledge/fold';

const PAGE_NUMBER =
  /^[-–—\s]*(?:(?:strona|str\.|page|p\.|slajd|slide)\s*)?(\d{1,4})(?:\s*(?:z|of|\/)\s*\d{1,4})?[-–—\s]*$/i;
const MARGIN_LINES = 2;
const MIN_REPEATS = 3;
const SHORT_FILE = 10;
/** A header that differs only in its number is a header when this many pages have it. */
const MIN_NUMBERED = 5;

interface Page {
  readonly number: number;
  readonly text: string;
}

/**
 * Drops the numbers that pages print on themselves, and all but the first copy of a line that most
 * pages have at their top or bottom. Everything else is material.
 */
export function withoutMargins(all: readonly Page[]): readonly Page[] {
  const pages = all.map(({ number, text }) => {
    const lines = text.split('\n');
    const written = lines.flatMap((line, index) => (line.trim() === '' ? [] : [index]));
    const margins = new Set([...written.slice(0, MARGIN_LINES), ...written.slice(-MARGIN_LINES)]);
    return { lines, margins, number };
  });

  // Slides that were left out of the file make the printed numbers run ahead of its pages.
  const shifts = new Map<number, number>();
  const shiftOf = (line: string, number: number) => {
    const printed = PAGE_NUMBER.exec(line)?.[1];
    return printed === undefined ? null : Number(printed) - number;
  };
  for (const { lines, margins, number } of pages) {
    const found = [...margins].map((index) => shiftOf(lines[index] ?? '', number));
    for (const shift of new Set(found)) {
      if (shift !== null) shifts.set(shift, (shifts.get(shift) ?? 0) + 1);
    }
  }
  const isPageNumber = (line: string, { lines, number }: (typeof pages)[number]) => {
    const shift = shiftOf(line, number);
    if (shift === null || (shift !== 0 && (shifts.get(shift) ?? 0) < MIN_REPEATS)) return false;
    // Cards are numbered 1, 2, 3 too, and one of them can have the number of the page.
    const printed = number + shift;
    return !lines.some((other) => [`${printed - 1}`, `${printed + 1}`].includes(other.trim()));
  };

  const keyOf = (line: string) => fold(line).replace(/\s+/g, ' ').trim();
  const numberedKeyOf = (line: string, number: number) =>
    keyOf(line).replace(/\d+/g, (digits) => (Number(digits) === number ? '#' : digits));
  const repeats = new Map<string, number>();
  for (const { lines, margins, number } of pages) {
    const written = [...margins].map((index) => lines[index] ?? '');
    const keys = written.flatMap((line) => [keyOf(line), numberedKeyOf(line, number)]);
    for (const key of new Set(keys)) repeats.set(key, (repeats.get(key) ?? 0) + 1);
  }
  // Long books have one header on the left pages and another on the right ones. In a short file, the
  // title of a few slides in a row would look like that.
  const others = pages.length - 1;
  const enough = Math.max(MIN_REPEATS, pages.length < SHORT_FILE ? others : others / 2);
  const seen = new Set<string>();
  const runningKeyOf = (line: string, number: number) => {
    const key = keyOf(line);
    if ((repeats.get(key) ?? 0) >= enough) return key;
    const numbered = numberedKeyOf(line, number);
    const isNumbered = (repeats.get(numbered) ?? 0) >= Math.max(enough, MIN_NUMBERED);
    return numbered.includes('#') && isNumbered ? numbered : null;
  };

  return pages.map((page) => {
    const { lines, margins, number } = page;
    const kept = lines.flatMap((line, index) => {
      if (line.trim() === '') return [line];
      if (isPageNumber(line, page)) return [];
      const running = margins.has(index) ? runningKeyOf(line, number) : null;
      if (running === null) return [line];
      if (seen.has(running)) return [];
      seen.add(running);
      // It is no part of the paragraph next to it.
      return ['', line, ''];
    });
    return { number, text: kept.join('\n') };
  });
}

/** The fields that some apps for notes keep above the text. */
export function withoutFrontMatter(text: string): string {
  const lines = text.split('\n');
  // Two lines across the page have the text of the student between them, not fields.
  const [first, second] = lines.map((line) => line.trim());
  if (first !== '---' || !/^[\w-]{1,40}:/.test(second ?? '')) return text;
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
  return end === -1 ? text : lines.slice(end + 1).join('\n');
}
