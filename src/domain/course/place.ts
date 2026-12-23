import type { LocalizedText } from '../knowledge/subject';
import { cleanPages } from './material';
import { withoutFrontMatter, withoutMargins } from './slide-margins';
import type { TopicFile } from './topic';

/** Where a text stands in the files of a topic. Notes without slides or pages have only a file. */
export type Place =
  | { readonly kind: 'slide' | 'page'; readonly file: string; readonly number: number }
  | { readonly kind: 'file'; readonly file: string };

/** The text of one slide or page, or of a whole file that has neither. */
export interface MaterialPart {
  readonly place: Place;
  /** From a heading such as "## Slajd 5: Rodzaje popytu", without the number. */
  readonly title: string | null;
  readonly text: string;
}

/** A presentation that was saved as a web page has its slides as headings in one long text. */
const SLIDE_HEADING = /^#{1,6}[ \t]+(?:slajd|slide)[ \t]+(\d{1,4})\b[ \t]*[:.–—-]?[ \t]*(.*)$/gim;
const MIN_SLIDES = 2;

export function partsOf(file: TopicFile): readonly MaterialPart[] {
  const pages = cleanPages(file);
  if (file.format === 'pdf' || file.format === 'pptx') {
    const kind = file.format === 'pptx' ? 'slide' : 'page';
    const numbered = pages.map((text, index) => ({
      number: file.pages[index]?.number ?? index + 1,
      text,
    }));
    return withoutMargins(numbered).map(({ number, text }) => ({
      place: { kind, file: file.name, number },
      title: null,
      text,
    }));
  }
  const text = withoutFrontMatter(pages.join('\n\n'));
  const headings = [...text.matchAll(SLIDE_HEADING)];
  const whole: Place = { kind: 'file', file: file.name };
  if (headings.length < MIN_SLIDES) return [{ place: whole, title: null, text }];
  const before = text.slice(0, headings[0]?.index);
  const slides = headings.map((heading, index): MaterialPart => {
    const [line, number, title = ''] = heading;
    return {
      place: { kind: 'slide', file: file.name, number: Number(number) },
      title: title.trim() === '' ? null : title.trim(),
      text: text.slice(heading.index + line.length, headings[index + 1]?.index).trim(),
    };
  });
  return before.trim() === '' ? slides : [{ place: whole, title: null, text: before }, ...slides];
}

export function isSamePlace(a: Place, b: Place): boolean {
  if (a.file !== b.file) return false;
  if (a.kind === 'file' || b.kind === 'file') return a.kind === b.kind;
  return a.number === b.number;
}

const NAMES = {
  slide: { pl: ['slajd', 'slajdy'], en: ['slide', 'slides'] },
  page: { pl: ['strona', 'strony'], en: ['page', 'pages'] },
} as const;

/** "slajdy 5–7, 15". The name of the file goes first when the map was made from several. */
export function placeText(places: readonly Place[], namesFile: boolean): LocalizedText {
  const files = [...new Set(places.map(({ file }) => file))];
  const inLanguage = (locale: 'pl' | 'en') =>
    files
      .map((file) => {
        const numbered = (['slide', 'page'] as const).flatMap((kind) => {
          const numbers = places.flatMap((place) =>
            place.kind === kind && place.file === file ? [place.number] : [],
          );
          if (numbers.length === 0) return [];
          const isOne = new Set(numbers).size === 1;
          return [`${NAMES[kind][locale][isOne ? 0 : 1]} ${ranges(numbers)}`];
        });
        return [...(namesFile || numbered.length === 0 ? [file] : []), ...numbered].join(', ');
      })
      .join('; ');
  return { pl: inLanguage('pl'), en: inLanguage('en') };
}

function ranges(numbers: readonly number[]): string {
  const spans: [number, number][] = [];
  for (const number of [...new Set(numbers)].sort((a, b) => a - b)) {
    const last = spans.at(-1);
    if (last !== undefined && last[1] === number - 1) last[1] = number;
    else spans.push([number, number]);
  }
  return spans.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(', ');
}
