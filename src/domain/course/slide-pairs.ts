import { fold } from '../knowledge/fold';
import {
  isCaption,
  isDashed,
  isLabel,
  MAX_TERM_WORDS,
  MAX_WORDS_IN_PARAGRAPH,
  splitTerm,
  type Term,
} from './device-names';
import { type Block, endsSentence, type Item, type Line, placesOf } from './sections';

const MIN_EXPLANATION = 25;
/** Below the captions of a slide. */
export const PAIR_RANK = 30;
export const TERM_RANK = 31;
/** Above the captions: a field can be one. */
export const FIELDS_RANK = 19;

/** Finds the names on a slide that stand next to each other, and what belongs to each of them. */
export function withPairs(blocks: readonly Block[]): readonly Block[] {
  const whole = withWholeItems(blocks);
  return namesOf(whole) ?? numbered(whole) ?? whole;
}

/** Whether the first line names only a part of the slide, and other lines name the rest. */
export function hasPairs(blocks: readonly Block[]): boolean {
  return namesOf(blocks) !== null || numbered(blocks)?.[0]?.kind === 'heading';
}

const namesOf = (blocks: readonly Block[]) =>
  namesBelow(blocks) ?? namesAboveFields(blocks) ?? parallels(blocks);

/** Null unless every paragraph of a page defines a name. */
export function definitionsOf(
  blocks: readonly Block[],
): readonly { readonly title: string; readonly blocks: readonly Block[] }[] | null {
  const definitions = blocks.flatMap((block, index) => {
    const term = definedIn(block, index === 0);
    if (term === null) return [];
    return [{ title: term.term, blocks: [{ ...(block as Line), text: term.definition }] }];
  });
  return definitions.length > 1 && definitions.length === blocks.length ? definitions : null;
}

type Heading = Extract<Block, { kind: 'heading' }>;

const isName = (block: Block | undefined): block is Line =>
  block?.kind === 'line' && isLabel(block.text);

const isSentence = (block: Block | undefined) =>
  block?.kind === 'line' && endsSentence(block.text) && !block.text.endsWith(':');

const headingOf = ({ places }: Block, text: string): Heading => ({
  kind: 'heading',
  rank: PAIR_RANK,
  text,
  places,
});

const numberOf = (block: Block | undefined) =>
  block?.kind === 'item' && /^\d/.test(block.mark) ? Number.parseInt(block.mark, 10) : null;

/** A line between points 1 and 2 of a list belongs to point 1, unless the points are titles. */
function withWholeItems(blocks: readonly Block[]): readonly Block[] {
  const steps = blocks.filter((block, index) => {
    const next = blocks[index + 1];
    return (
      numberOf(block) !== null &&
      isName({ ...block, kind: 'line' } as Line) &&
      next?.kind === 'line'
    );
  });
  if (steps.length > 1 && steps.length * 2 > blocks.filter((block) => numberOf(block)).length) {
    return blocks;
  }
  const result: Block[] = [];
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index];
    if (block === undefined) break;
    const number = numberOf(block);
    const end = blocks.findIndex((other, at) => at > index && other.kind !== 'line');
    if (number === null || end === -1 || numberOf(blocks[end]) !== number + 1) {
      result.push(block);
      continue;
    }
    const lines = blocks.slice(index, end) as readonly (Item | Line)[];
    const text = lines
      .map((line, at) => `${at === 0 ? '' : /^\p{Ll}/u.test(line.text) ? ' ' : '\n'}${line.text}`)
      .join('');
    result.push({ ...(block as Item), text, places: placesOf(lines) });
    index = end - 1;
  }
  return result;
}

/**
 * A slide can print every name below its explanation. It shows only when the first explanation has no
 * name above it, the last name has nothing below it, and the two take turns in between.
 */
function namesBelow(blocks: readonly Block[]): readonly Block[] | null {
  const groups: Block[][] = [[]];
  for (const block of blocks) {
    if (block.kind === 'table' || block.kind === 'heading') return null;
    groups.at(-1)?.push(block);
    if (isName(block)) groups.push([]);
  }
  const rest = groups.pop() ?? [];
  const isExact = groups.every((group) => {
    const explanation = group.slice(0, -1);
    const isOne = explanation.length === 1 || explanation.every(({ kind }) => kind === 'item');
    const size = explanation.reduce(
      (sum, block) => sum + ('text' in block ? block.text.length : 0),
      0,
    );
    return explanation.length > 0 && isOne && size >= MIN_EXPLANATION;
  });
  const [first] = blocks;
  const isClear = groups.length > 2 || first?.kind === 'item';
  if (rest.length > 0 || groups.length < 2 || !isExact || !isClear) return null;
  return groups.flatMap((group) => {
    const name = group.at(-1) as Line;
    return [headingOf(name, name.text), ...group.slice(0, -1)];
  });
}

/** The first line names a part of the slide, and later lines with the same shape name the others. */
function parallels(blocks: readonly Block[]): readonly Block[] | null {
  const [first] = blocks;
  if (first?.kind !== 'line') return null;
  const terms = blocks.map((block, index) => definedIn(block, index === 0));
  if (terms[0]) {
    if (terms.filter((term) => term !== null).length < 2) return null;
    return blocks.flatMap((block, index): readonly Block[] => {
      const term = terms[index];
      if (!term) return [block];
      const definition = { ...(block as Line), text: term.definition, isApart: false };
      return [{ ...headingOf(block, term.term), rank: TERM_RANK }, definition];
    });
  }
  if (!isName(first) || isCaption(first.text)) return null;
  const names = blocks.map((block) => (isName(block) ? block.text : null));
  const isNext = names.map((name) => name !== null && isParallel(name, first.text));
  // Names one right after another are a list.
  const isEmpty = isNext.some((isOne, index) => isOne && isNext[index + 1] !== false);
  if (isEmpty || isNext.filter(Boolean).length < 2) return null;
  // Several families of names are the labels of a diagram.
  const others = names.filter(
    (name, index) => name !== null && /^\p{L}/u.test(name) && !isNext[index],
  );
  const isDiagram = others.some((name, index) =>
    others.slice(index + 1).some((other) => isParallel(name ?? '', other ?? '') && name !== other),
  );
  if (isDiagram) return null;
  return blocks.map((block, index) => {
    const [above, below] = [blocks[index - 1], blocks[index + 1]];
    const isBetween =
      (isSentence(above) || above?.kind === 'item') &&
      isSentence(below) &&
      block.kind === 'line' &&
      block.isApart;
    const name = names[index] ?? null;
    return name !== null && (isNext[index] || isBetween) ? headingOf(block, name) : block;
  });
}

/** "Zapasy – rzeczowe składniki, które…" is a definition. "Targeting – wybór segmentu" is a title. */
function definedIn(block: Block, isFirst: boolean): Term | null {
  const maxWords = isFirst ? MAX_TERM_WORDS : MAX_WORDS_IN_PARAGRAPH;
  if (block.kind !== 'line' || !block.isApart || !isDashed(block.text, maxWords)) return null;
  const term = splitTerm(block.text, maxWords);
  const definition = term?.definition ?? '';
  const isShort = definition.length < MIN_EXPLANATION || isLabel(definition);
  return isShort || /^https?:/.test(definition) ? null : term;
}

/** "Popyt krajowy" and "Popyt zagraniczny", or "Zewnętrzni klienci" and "Wewnętrzni klienci". */
export function isParallel(text: string, other: string): boolean {
  const [words = [], others = []] = [text, other].map((name) => fold(name).split(/\s+/));
  if (words.length < 2 || others.length < 2) return false;
  if (text === other) return true;
  const isNewStart = words[0] !== others[0];
  const isSameRest =
    words.length > 2 && words.slice(1, 3).join(' ') === others.slice(1, 3).join(' ');
  if (isNewStart && isSameRest) return true;
  if (words.length !== others.length) return false;
  const different = words.filter((word, index) => word !== others[index]).length;
  return different === 1 || (isNewStart && words.at(-1) === others.at(-1));
}

const NUMBERED_NAME = /^(\d{1,2}) (?=\p{Lu})/u;
const YEAR_NAME = /^([12]\d{3})(?:\s?[–-]\s?\d{2,4}|\+)?(?= \p{L}|$)/u;
const CENTURY_NAME = /^([IVX]{1,5})(?:\s?[–-]\s?[IVX]{1,5})? w\. (?=.)/u;
const MAX_YEAR_NAME = 60;

/** "1 Pytaj na czas", "2 Domknij pętlę", "3 Mierz koszt", or the years of a timeline. */
function numbered(blocks: readonly Block[]): readonly Block[] | null {
  const numbersOf = (pattern: RegExp) =>
    blocks.map((block) => {
      const isStart = block.kind === 'line' && block.isApart;
      const [, number] = (isStart && pattern.exec(block.text)) || [];
      return number === undefined ? null : Number(number) || 0;
    });
  return (
    openedBy(blocks, numbersOf(NUMBERED_NAME), (number, above) => number === above + 1) ??
    openedBy(
      blocks,
      numbersOf(YEAR_NAME).map((year, index) => {
        const block = blocks[index];
        return block?.kind === 'line' && block.text.length <= MAX_YEAR_NAME ? year : null;
      }),
      (year, above) => year >= above,
    ) ??
    openedBy(blocks, numbersOf(CENTURY_NAME), () => true)
  );
}

function openedBy(
  blocks: readonly Block[],
  numbers: readonly (number | null)[],
  isNext: (number: number, above: number) => boolean,
): readonly Block[] | null {
  const names = numbers.flatMap((number, index) => (number === null ? [] : [{ number, index }]));
  const isRun = names.every(({ number, index }, at) => {
    const above = names[at - 1];
    const isEmpty = index + 1 === blocks.length || names[at + 1]?.index === index + 1;
    return !isEmpty && (above === undefined || isNext(number, above.number));
  });
  if (names.length < 3 || !isRun) return null;
  return blocks.map((block, index) =>
    typeof numbers[index] === 'number' ? headingOf(block, (block as Line).text) : block,
  );
}

/** "Persona A", "Źródło", …, "Persona B", "Źródło", …: the names stand above the first field. */
function namesAboveFields(blocks: readonly Block[]): readonly Block[] | null {
  const texts = blocks.map((block) => (isName(block) ? block.text : null));
  const field = texts.find(
    (text) => text !== null && texts.filter((other) => other === text).length > 2,
  );
  if (field === undefined || field === null) return null;
  const fields = texts.flatMap((text, index) => (text === field ? [index] : []));
  // Every name has as many lines as the shortest one.
  const heights = fields.map((at) => at - 1 - texts.slice(0, at).lastIndexOf(null));
  const height = Math.min(...heights);
  const names = fields.map((at) => at - height);
  const isEach = new Set(names.map((at) => texts[at])).size === fields.length;
  // In a diagram one label comes back at any distance.
  const sizes = names.slice(1).map((at, index) => at - (names[index] ?? 0));
  const isEven = Math.max(...sizes) - Math.min(...sizes) <= 1;
  if (height < 1 || !isEach || !isEven) return null;
  return blocks.map((block, index) =>
    names.includes(index) ? { ...headingOf(block, texts[index] ?? ''), rank: FIELDS_RANK } : block,
  );
}
