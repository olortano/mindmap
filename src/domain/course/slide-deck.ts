import { fold } from '../knowledge/fold';
import { bodyOf, withoutTwins } from './device-body';
import { isChart, isLabel, splitTerm } from './device-names';
import type { Place } from './place';
import {
  type Block,
  type Content,
  countersOf,
  firstSentence,
  hasText,
  placesOf,
  type Section,
  SLIDE_OF_SLIDES,
} from './sections';
import { definitionsOf, hasPairs, isParallel } from './slide-pairs';

export interface Slide {
  readonly place: Place;
  /** Null when the title is among the blocks. */
  readonly title: string | null;
  readonly blocks: readonly Block[];
}

/** The slides that share a title. */
interface Group {
  readonly title: string;
  readonly places: Place[];
  readonly bodies: (readonly Block[])[];
  readonly children: Group[];
}

/** Slides about one thing share a section, wherever they stand, and a divider holds those after it. */
export function readDeck(slides: readonly Slide[]): Content {
  const known = new Map<string, Group>();
  const root: Group = { title: '', places: [], bodies: [], children: [] };
  let divider = root;
  let last = root;
  const all = slides.flatMap(split).map(titled);
  all.forEach(({ place, title, blocks, isName }, index) => {
    if (title === null) {
      // A page with nothing but a link or a number goes on with what stood before it.
      if (blocks.length > 0) {
        last.places.push(place);
        last.bodies.push(blocks);
      }
      return;
    }
    const key = keyOf(title);
    const next = all[index + 1];
    // Several titles one after another have pictures below them, and hold nothing.
    const isEmptyNext =
      next?.blocks.length === 0 && next.title !== null && keyOf(next.title) !== key;
    const isDivider = blocks.length === 0 && isName && next !== undefined && !isEmptyNext;
    const same = known.get(key);
    const group: Group = same ?? { title, places: [], bodies: [], children: [] };
    if (same === undefined) {
      (partOf(title, known) ?? (isDivider ? root : divider)).children.push(group);
      known.set(key, group);
    }
    group.places.push(place);
    if (blocks.length > 0) group.bodies.push(blocks);
    if (isDivider) divider = group;
    last = group;
  });
  return contentOf(root);
}

const CONTINUED = /[\s(–-]+(?:cd\.?|c\.\s?d\.|ciąg dalszy|cont\.?|cont['’]d|continued)\s*\)?$/i;

const withoutCount = (title: string) => title.replace(SLIDE_OF_SLIDES, '').replace(CONTINUED, '');

function keyOf(title: string): string {
  const start = title.slice(0, 200);
  const key = fold(withoutCount(start) || start).replace(/[^\p{L}\p{N}]+/gu, ' ');
  return key.trim() || title;
}

/** "Bilans spółki – aktywa" is a part of "Bilans spółki", when a slide before it has that title. */
function partOf(title: string, known: ReadonlyMap<string, Group>): Group | undefined {
  const [, whole = ''] = /^(.{3,200}?)(?:\s+[–—-]\s+|:\s+)\S/su.exec(title) ?? [];
  return whole.includes(' ') ? known.get(keyOf(whole)) : undefined;
}

const isAddress = (text: string) => /^(?:https?|file):\/\/|^www\.|^\S*\.\S+\/\S*$/.test(text);
/** The date in the footer of a slide. */
const FOOTER = /^\d{1,4}[-/.](?:\d{1,2}|\p{L}{3})[-/.]\d{2,4}(?:\s|$)/u;
const canName = (text: string) =>
  /\p{L}{3}|\p{Lo}/u.test(text) && !isAddress(text) && !FOOTER.test(text);
const MAX_LINES_ABOVE_TITLE = 3;

interface TitledSlide extends Slide {
  /** Whether the title is a name, and not a statement that says all by itself. */
  readonly isName: boolean;
}

function titled({ place, title, blocks }: Slide): TitledSlide {
  if (title !== null && !isAddress(title)) {
    const [first] = blocks;
    const isRepeated = first?.kind === 'line' && first.text === title;
    const rest = isRepeated ? blocks.slice(1) : blocks;
    return { place, title: withoutStop(title), blocks: rest, isName: true };
  }
  const address: readonly Block[] =
    title === null ? [] : [{ kind: 'line', text: title, isApart: true, places: [place] }];
  const all = [...withWholeTitle(blocks), ...address];
  const texts = textsOf(all);
  const isQuestion = texts.includes('A') && texts.includes('B');
  const index = all
    .slice(0, isQuestion ? all.length : MAX_LINES_ABOVE_TITLE)
    .findIndex((block, at) => {
      const isAnswer = isQuestion && /^\p{Lu}$/u.test(texts[at - 1] ?? '');
      return block.kind !== 'table' && canName(block.text) && !isAnswer;
    });
  const block = all[index];
  if (block === undefined || block.kind === 'table') {
    return { place, title: null, blocks: all, isName: false };
  }
  const text = withoutCount(block.text);
  const sentence = firstSentence(text);
  // A paragraph with more than its first sentence stays whole below it.
  const rest =
    sentence.length < text.length
      ? all
      : all.toSpliced(index, 2, ...all.slice(index + 1, index + 2).map(apartFrom(block)));
  const isName = isLabel(text.replace(/\?$/, ''));
  return { place, title: withoutStop(sentence), blocks: rest, isName };
}

/** A line that stood right below the title starts the text. */
const apartFrom = (title: Block) => (block: Block) =>
  block.kind === 'line' && title.kind === 'line' && title.isApart
    ? { ...block, isApart: true }
    : block;

/** "1 " for "1 Audyt", and "wariant # –" for "Wariant 2 – eksport". */
function seriesOf(text: string): string | null {
  if (/^\d{1,2} \p{Lu}/u.test(text)) return '#';
  const [start = ''] = /^\p{L}.{3,60}?\d{1,4}\s+[–—-]\s/u.exec(text) ?? [];
  return start === '' ? null : fold(start).replace(/\d+/g, '#');
}

/** A page can hold several slides, or points: the title of each has the next number. */
function split(slide: Slide): readonly Slide[] {
  const { title, blocks } = slide;
  const definitions = title === null ? definitionsOf(blocks) : null;
  if (definitions !== null) return definitions.map((definition) => ({ ...slide, ...definition }));
  const seriesAt = (index: number) => {
    const block = blocks[index];
    return block?.kind === 'line' && block.isApart ? seriesOf(block.text) : null;
  };
  const series = title === null ? seriesAt(0) : null;
  if (series === null) return [slide];
  const starts = blocks.flatMap((_, index) => (seriesAt(index) === series ? [index] : []));
  const isEmpty = starts.some((at) => at + 1 === blocks.length || starts.includes(at + 1));
  if (isEmpty || starts.length < (series === '#' ? 3 : 2)) return [slide];
  return starts.map((at, index) => ({ ...slide, blocks: blocks.slice(at, starts[index + 1]) }));
}

/** A slide with nothing but a title can break it into two lines. */
function withWholeTitle(blocks: readonly Block[]): readonly Block[] {
  const [first, second, ...others] = blocks;
  if (first?.kind !== 'line' || second?.kind !== 'line' || others.length > 0) return blocks;
  const isRest = /^\p{Ll}/u.test(second.text) && second.text.split(' ').length <= 3;
  return isRest ? [{ ...first, text: `${first.text} ${second.text}` }] : blocks;
}

function withoutStop(title: string): string {
  const text = title.replace(/[\s.,;:]{1,9}$/, '');
  return hasText(text) ? text : title;
}

function sectionsOf(group: Group): readonly Section[] {
  const content = contentOf(group);
  return apart({ ...content, title: group.title, places: placesOf([group, content]) });
}

/** "Metoda bezpośrednia" and "Metoda pośrednia" on one slide stand next to each other. */
function apart(section: Section): readonly Section[] {
  const { title, paragraphs, children } = section;
  const isRow = children.length > 0 && children.every((child) => isParallel(child.title, title));
  return isRow && paragraphs.length > 0 ? [{ ...section, children: [] }, ...children] : [section];
}

function contentOf(group: Group): Content {
  const own = joinedBodies(withoutCopies(group.bodies));
  return { ...own, children: [...own.children, ...group.children.flatMap(sectionsOf)] };
}

const textsOf = (blocks: readonly Block[]) =>
  blocks.map((block) => (block.kind === 'table' ? JSON.stringify(block.rows) : block.text));

/** An animation leaves several slides that differ only in how much of the last one they show. */
function withoutCopies(bodies: readonly (readonly Block[])[]): readonly (readonly Block[])[] {
  const kept: (readonly Block[])[] = [];
  for (const body of bodies) {
    const texts = new Set(textsOf(body));
    const above = kept.at(-1);
    if (above === undefined || !textsOf(above).every((text) => texts.has(text))) {
      kept.push(body);
      continue;
    }
    const places = placesOf([...above, ...body]);
    kept[kept.length - 1] = body.map((block) => ({ ...block, places }));
  }
  return kept;
}

/** What several slides with one title say. A slide about a part of it becomes a section. */
function joinedBodies(bodies: readonly (readonly Block[])[]): Content {
  const [only = [], ...others] = bodies;
  if (others.length === 0) return bodyOf(only, true);
  const shared = sharedStart(bodies);
  const places = placesOf(bodies.flat());
  const agenda = only.slice(0, shared).map((block) => ({ ...block, places }));
  const rests = bodies.map((body) => body.slice(shared)).filter(({ length }) => length > 0);
  const parts = [bodyOf(agenda, true), ...rests.map(partOfTitle)];
  return {
    places: placesOf(parts),
    paragraphs: parts.flatMap(({ paragraphs }) => paragraphs),
    children: withoutTwins(parts.flatMap(({ children }) => children)),
  };
}

function sharedStart(bodies: readonly (readonly Block[])[]): number {
  const [first = [], ...others] = bodies.map(textsOf);
  const end = first.findIndex((text, index) => others.some((texts) => texts[index] !== text));
  return end === -1 ? first.length : end;
}

function partOfTitle(blocks: readonly Block[]): Content {
  const name = nameOf(blocks);
  if (name === null) return bodyOf(blocks, true);
  const places = placesOf(blocks);
  const section = { ...bodyOf(name.blocks, true), title: name.title, places };
  return { places: [], paragraphs: [], children: apart(section) };
}

/** Below this, a slide only adds a few points to the slides with the same title. */
const MIN_PART = 160;

function nameOf(
  blocks: readonly Block[],
): { readonly title: string; readonly blocks: readonly Block[] } | null {
  const [first, ...rest] = blocks;
  if (first === undefined || first.kind === 'table' || first.kind === 'item') return null;
  if (hasPairs(blocks) || isChart(blocks, countersOf(textsOf(blocks)))) return null;
  const term = splitTerm(first.text);
  if (first.kind === 'line' && term !== null) {
    return { title: term.term, blocks: [{ ...first, text: term.definition }, ...rest] };
  }
  if (rest.length > 0 && (first.kind === 'heading' || isLabel(first.text))) {
    return { title: withoutStop(first.text), blocks: rest };
  }
  const size = textsOf(blocks).reduce((sum, { length }) => sum + length, 0);
  if (size < MIN_PART || !canName(first.text)) return null;
  const sentence = firstSentence(first.text);
  // The first book of a bibliography.
  if (/\(\d{4}[a-z]?\)\.?$/.test(sentence)) return null;
  // The sentence that introduces a list stays above it.
  const isWhole = sentence.length < first.text.length || first.text.endsWith(':');
  return { title: withoutStop(sentence), blocks: isWhole ? blocks : rest };
}
