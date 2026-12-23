import { fold } from '../knowledge/fold';
import {
  canStart,
  explains,
  isCaption,
  isChart,
  isDashed,
  isLabel,
  MAX_WORDS_IN_PARAGRAPH,
  splitTerm,
} from './device-names';
import type { Place } from './place';
import {
  type Block,
  type Content,
  countersOf,
  hasText,
  type Item,
  type Line,
  placesOf,
  type Section,
  type Table,
} from './sections';
import { FIELDS_RANK, PAIR_RANK, TERM_RANK, withPairs } from './slide-pairs';

interface Growing {
  readonly title: string;
  readonly places: Place[];
  readonly paragraphs: string[];
  readonly children: Growing[];
}

const growing = (title: string, places: readonly Place[]): Growing => ({
  title,
  places: [...places],
  paragraphs: [],
  children: [],
});

function addChild(parent: Growing, title: string, places: readonly Place[]): Growing {
  const child = growing(title, places);
  parent.children.push(child);
  return child;
}

/** What the blocks say, nested by their headings, lists, tables and terms. */
export function bodyOf(blocks: readonly Block[], isSlide: boolean): Content {
  const counters = isSlide ? countersOf(blocks.map(textOf)) : new Set<string>();
  const steps = isSlide
    ? withoutOverflow(
        withCaptions(withPairs(withQuantities(blocks, counters)), !isChart(blocks, counters)),
      )
    : blocks.map(ranked);
  const isInCards = isSlide && !isChart(blocks, counters);
  const root = growing('', []);
  let path: readonly { readonly rank: number; readonly section: Growing }[] = [
    { rank: Number.NEGATIVE_INFINITY, section: root },
  ];
  let segment: Block[] = [];
  const flush = () => {
    const { section, rank } = path.at(-1) ?? { section: root, rank: null };
    for (const { places } of segment) section.places.push(...places);
    if (rank !== null && rank >= PAIR_RANK) addLinesAndLists(section, segment);
    else fill(section, segment, { isSlide, isInCards, counters });
    segment = [];
  };
  for (const { block, rank, isEnd } of steps) {
    if (rank !== null) {
      flush();
      path = path.filter((open) => open.section === root || open.rank < rank);
    }
    if (rank !== null && !isEnd) {
      const parent = path.at(-1)?.section ?? root;
      path = [...path, { rank, section: addChild(parent, textOf(block), block.places) }];
    } else {
      segment.push(block);
    }
  }
  flush();
  return finished(root, isSlide);
}

function finished(growing: Growing, isSlide: boolean): Section {
  const { title, paragraphs } = growing;
  const places = placesOf([growing]);
  const read = growing.children.map((child) => finished(child, isSlide));
  if (!isSlide) return { title, places, paragraphs, children: withoutRepeats(read) };
  const children = withoutTwins(read);
  const [only] = children;
  // One part that is all there is does not need a section of its own.
  if (paragraphs.length === 0 && children.length === 1 && only?.children.length === 0) {
    const inner = [only.title, ...only.paragraphs];
    return { title, places: placesOf([{ places }, only]), paragraphs: inner, children: [] };
  }
  return { title, places, paragraphs, children };
}

/** One thing can stand on a card and again in a table, or on several slides with one title. */
export function withoutTwins(sections: readonly Section[]): readonly Section[] {
  const known = new Map<string, Section[]>();
  for (const section of sections) {
    const twins = known.get(section.title);
    if (twins === undefined) known.set(section.title, [section]);
    else twins.push(section);
  }
  return [...known.values()].map(joined);
}

/** A table in a PDF can print one title again above every row. */
function withoutRepeats(sections: readonly Section[]): readonly Section[] {
  const groups: Section[][] = [];
  for (const section of sections) {
    const last = groups.at(-1);
    if (last?.[0]?.title === section.title) last.push(section);
    else groups.push([section]);
  }
  return groups.map(joined);
}

function joined(twins: readonly Section[]): Section {
  const [first] = twins;
  if (first !== undefined && twins.length === 1) return first;
  return {
    title: first?.title ?? '',
    places: placesOf(twins),
    paragraphs: twins.flatMap(({ paragraphs }) => paragraphs),
    children: withoutTwins(twins.flatMap(({ children }) => children)),
  };
}

function textOf(block: Block): string {
  if (block.kind === 'table') return block.rows.map((row) => row.join(' | ')).join('\n');
  // The number of an item belongs to its title: "1. Crawling".
  return block.kind === 'item' && block.mark !== '•' ? `${block.mark} ${block.text}` : block.text;
}

interface Ranked {
  readonly block: Block;
  /** Set when the block opens a section, or ends the open ones. */
  readonly rank: number | null;
  /** Whether it stands after the open sections of this rank, and opens none. */
  readonly isEnd: boolean;
}

const ranked = (block: Block): Ranked => ({
  block,
  rank: block.kind === 'heading' ? block.rank : null,
  isEnd: false,
});

/** This belongs to the whole slide, and not to the last caption above it. */
const ASIDE = Number.NEGATIVE_INFINITY;
/** Below the headings of Markdown. */
const CAPTION_RANK = 20;
const OF_THE_SLIDE =
  /^(?:zrod(?:lo|la)|sources?|(?:kluczowy |glowny )?wniosek|conclusion|uwaga)\b[^:]{0,20}:/;

/** Finds the lines in capitals, and the numbered items that have text of their own below them. */
function withCaptions(blocks: readonly Block[], hasShortNames: boolean): readonly Ranked[] {
  const isNumbered = blocks.map((block, index) => {
    const next = blocks[index + 1];
    const isTitle = block.kind === 'item' && /^\d/.test(block.mark) && isLabel(block.text);
    return isTitle && next !== undefined && next.kind !== 'item';
  });
  const isSteps = isNumbered.filter(Boolean).length > 1;
  const isField = (text: string) => blocks.filter((block) => textOf(block) === text).length > 2;
  const isCaps = blocks.map(
    (block) => block.kind === 'line' && isCaption(block.text) && !isField(block.text),
  );
  const steps = isSteps ? isNumbered.flatMap((isStep, index) => (isStep ? [index] : [])) : [];
  // Captions between the steps are parts of them. After the last step they are new sections.
  const isInside = isCaps.some((isCap, index) => {
    return isCap && index > (steps[0] ?? index) && index < (steps.at(-1) ?? index);
  });
  const order: string[] = isInside ? [] : ['caption', 'step'];
  let isCaptioned = false;
  let hasContent = true;
  return blocks.map((block, index) => {
    if (block.kind === 'heading') return ranked(block);
    const isStep = isSteps && isNumbered[index] === true;
    const hasTextBelow = index + 1 < blocks.length && !isCaps[index + 1];
    // "LCP" is a title too, but only a caption above it shows that it does not go on with a card.
    const isShortName =
      hasShortNames && isCaptioned && block.kind === 'line' && ACRONYM.test(block.text);
    const isTitle = (isCaps[index] || isShortName) && hasTextBelow;
    const opens = isStep ? 'step' : isTitle ? 'caption' : null;
    if (opens !== null) {
      if (!order.includes(opens)) order.push(opens);
      isCaptioned = true;
      hasContent = false;
      return { block, rank: CAPTION_RANK + order.indexOf(opens), isEnd: false };
    }
    const isAside =
      block.kind === 'table' || (block.kind === 'line' && OF_THE_SLIDE.test(fold(block.text)));
    const rank = isAside && hasContent ? ASIDE : null;
    hasContent = true;
    return { block, rank, isEnd: rank !== null };
  });
}

/**
 * Nothing shows where the last of several parts ends. When it is longer than all those before it, the
 * rest of it is about the whole slide.
 */
function withoutOverflow(steps: readonly Ranked[]): readonly Ranked[] {
  const result = [...steps];
  const ranks = new Set(steps.flatMap(({ rank }) => (rank === null ? [] : [rank])));
  for (const rank of [...ranks].filter((rank) => rank >= FIELDS_RANK)) {
    let above: Size[] = [];
    let start = -1;
    const close = (end: number) => {
      if (start === -1 || above.length < (rank >= PAIR_RANK ? 1 : 2)) return;
      const most = {
        parts: Math.max(...above.map(({ parts }) => parts)),
        statements: Math.max(...above.map(({ statements }) => statements)),
      };
      const from = start + 1;
      const cut = steps.findIndex((step, index) => {
        if (index <= from || index >= end || step.rank !== null) return false;
        // A definition is one paragraph.
        if (rank === TERM_RANK) return step.block.kind === 'line' && step.block.isApart;
        if (!isStatement(step.block)) return false;
        const { parts, statements } = sizeOf(steps, from, index + 1);
        return parts > most.parts || statements > most.statements;
      });
      const block = steps[cut]?.block;
      if (block !== undefined) result[cut] = { block, rank, isEnd: true };
    };
    steps.forEach((step, index) => {
      if (step.rank === null || step.rank > rank) return;
      const isNext = step.rank === rank && !step.isEnd;
      if (isNext && start !== -1) above.push(sizeOf(steps, start + 1, index));
      if (!isNext) {
        close(index);
        above = [];
      }
      start = isNext ? index : -1;
    });
    close(steps.length);
  }
  return result;
}

interface Size {
  /** A list is one part. */
  readonly parts: number;
  readonly statements: number;
}

function sizeOf(steps: readonly Ranked[], from: number, end: number): Size {
  const blocks = steps.slice(from, end).map(({ block }) => block);
  const isPart = (block: Block, index: number) =>
    block.kind !== 'item' || blocks[index - 1]?.kind !== 'item';
  return { parts: blocks.filter(isPart).length, statements: blocks.filter(isStatement).length };
}

/** A line that can stand by itself. A short one can be the rest of a table. */
const isStatement = (block: Block) =>
  block.kind === 'line' && block.isApart && /[.!?…]$|^.{44,}[^\d%]$/su.test(block.text);

const ACRONYM = /^\p{Lu}[\p{Lu}\d]{1,3}$/u;

interface Reading {
  readonly isSlide: boolean;
  /** Whether the short lines can be titles of the lines below them. */
  readonly isInCards: boolean;
  readonly counters: ReadonlySet<string>;
}

function fill(section: Growing, blocks: readonly Block[], reading: Reading) {
  let index = 0;
  const run = <Kind extends Block['kind']>(kind: Kind) => {
    const found: Extract<Block, { kind: Kind }>[] = [];
    for (let block = blocks[index]; block?.kind === kind; block = blocks[index]) {
      found.push(block as Extract<Block, { kind: Kind }>);
      index += 1;
    }
    return found;
  };
  while (index < blocks.length) {
    const lines = run('line');
    const items = run('item');
    const last = lines.at(-1);
    // A short line right above a list is the title of the list.
    if (reading.isSlide && last !== undefined && items.length > 0 && isLabel(last.text)) {
      addLines(section, lines.slice(0, -1), reading);
      addList(addChild(section, last.text, placesOf([last, ...items])), items);
    } else {
      addLines(section, lines, reading);
      addList(section, items);
    }
    for (const table of run('table')) addTable(section, table);
    if (blocks[index]?.kind === 'heading') index += 1;
  }
}

/** The short lines below one of several names are not names themselves. */
function addLinesAndLists(section: Growing, blocks: readonly Block[]) {
  let texts: string[] = [];
  blocks.forEach((block, index) => {
    if (block.kind === 'line') texts.push(block.text);
    if (block.kind === 'line' && blocks[index + 1]?.kind === 'line') return;
    say(section, texts);
    texts = [];
    if (block.kind === 'table') addTable(section, block);
    if (block.kind !== 'item' || blocks[index - 1]?.kind === 'item') return;
    const end = blocks.findIndex((other, at) => at > index && other.kind !== 'item');
    addList(section, blocks.slice(index, end === -1 ? blocks.length : end) as readonly Item[]);
  });
}

/** Short lines stay together, and everything else is a paragraph. */
function say(section: Growing, texts: readonly string[]) {
  let isOpen = false;
  for (const text of texts) {
    const isShort = !/[.!?…]$/.test(text) && text.length <= 100;
    const last = section.paragraphs.length - 1;
    if (isShort && isOpen) section.paragraphs[last] += `\n${text}`;
    else section.paragraphs.push(text);
    isOpen = isShort;
  }
}

/** A list below the sentence that introduces it is one paragraph with it. */
function sayList(section: Growing, lines: readonly string[]) {
  if (lines.length === 0) return;
  const last = section.paragraphs.length - 1;
  const text = lines.join('\n');
  if (section.paragraphs[last]?.endsWith(':')) section.paragraphs[last] += `\n${text}`;
  else section.paragraphs.push(text);
}

/** "81%", "100 000", "≤ 2,5 s", or the letter of an answer. Alone it says nothing. */
const QUANTITY = /^(?:\p{Lu}|[~≈≤≥<>+-]?\s?\d[\d\s.,:–-]{0,14}(?:%|\+|\p{L}{1,3})?)$/u;

/** "15" above "Marketing 4.0" is what is left of the design. "12" above "krajów" is not. */
const isStray = (number: string | null, next: string) =>
  /^\d{1,3}$/.test(number ?? '') && !/^\p{Ll}/u.test(next);

/**
 * A number that stands alone goes on in the line below, or in the one above when every label has its
 * number under it. Several numbers in a row have lost their labels, and stay as they are.
 */
function withQuantities(blocks: readonly Block[], counters: ReadonlySet<string>): readonly Block[] {
  const textAt = (index: number) => {
    const block = blocks[index];
    return block?.kind === 'line' && !counters.has(block.text) ? block.text : null;
  };
  const isAnswer = blocks.some((_, index) => textAt(index) === 'B');
  const isAlone = blocks.map((_, index) => {
    const text = textAt(index) ?? '';
    // A letter of a word like SOSTAC stands below its card, and there it says nothing about the next.
    const isInitial = /^\p{Lu}$/u.test(text) && !isAnswer;
    return QUANTITY.test(text) && !(isInitial && !textAt(index + 1)?.startsWith(text));
  });
  const alone = isAlone.flatMap((isOne, index) => (isOne ? [index] : []));
  const isRest = alone.some((index) => /^\p{Ll}/u.test(textAt(index + 1) ?? ''));
  if (isUnclear(alone) && !isRest) return blocks;
  const goesUp = blocks.map(() => false);
  for (let index = blocks.length - 1; index > 0; index -= 1) {
    if (!isAlone[index]) continue;
    const isEnd = textAt(index + 1) === null || goesUp[index + 2] === true;
    const hasLabel = isAlone[index - 2] === true || goesUp[index + 2] === true;
    goesUp[index] = isEnd && hasLabel && isLabel(textAt(index - 1) ?? '');
  }
  const result: Block[] = [];
  blocks.forEach((block, index) => {
    const isPair = isAlone[index - 1] && !isAlone[index - 2] && !isAlone[index];
    const goesOn = isPair && !goesUp[index - 1] && !isStray(textAt(index - 1), textOf(block));
    const last = result.at(-1);
    if (block.kind === 'line' && last?.kind === 'line' && textAt(index) !== null) {
      if (goesOn || (goesUp[index] && !isAlone[index - 1])) {
        const text = `${last.text}${goesOn ? '' : ':'} ${block.text}`;
        result[result.length - 1] = { ...last, text, places: placesOf([last, block]) };
        return;
      }
    }
    result.push(block);
  });
  return result;
}

/** A number after every two or more lines can belong to those above it as well as to those below. */
function isUnclear(numbers: readonly number[]): boolean {
  const steps = numbers.slice(1).map((at, index) => at - (numbers[index] ?? 0));
  const [first = 0] = numbers;
  const isEven = steps.every((step) => step === steps[0] && step > 2);
  return first > 1 && steps.length > 1 && isEven;
}

/** A card is a title with its explanation, and everything else is a line. */
type Piece = { readonly card: readonly Line[] } | { readonly line: Line };

function addLines(section: Growing, lines: readonly Line[], { isInCards, counters }: Reading) {
  if (lines.length === 0) return;
  const counted = lines.filter(({ text }) => !counters.has(text));
  const pieces = isInCards
    ? withoutLabels(cardsByCounters(lines, counters) ?? cardsByShape(lines))
    : counted.map((line) => ({ line }));
  let waiting: Line[] = [];
  const flush = () => {
    addTermsOf(section, waiting);
    waiting = [];
  };
  for (const piece of pieces) {
    if ('line' in piece) {
      waiting.push(piece.line);
      continue;
    }
    flush();
    const [title, ...body] = piece.card;
    if (title !== undefined) {
      addTermsOf(addChild(section, title.text, placesOf(piece.card)), body);
    }
  }
  flush();
}

/** The labels of a diagram look like cards, but they explain nothing about each other. */
function withoutLabels(pieces: readonly Piece[]): readonly Piece[] {
  const cards = pieces.flatMap((piece) => ('card' in piece ? [piece.card] : []));
  const explained = cards.filter(([, ...body]) => {
    return body.some(({ text }) => explains(text));
  });
  if (explained.length * 2 > cards.length) return pieces;
  return pieces.flatMap((piece) =>
    'card' in piece ? piece.card.map((line) => ({ line })) : [piece],
  );
}

function addTermsOf(section: Growing, lines: readonly Line[]) {
  const terms = lines.map(({ text }) => splitTerm(text, MAX_WORDS_IN_PARAGRAPH));
  let texts: string[] = [];
  lines.forEach(({ text, places }, index) => {
    const term = terms[index];
    if (term && (terms[index - 1] || terms[index + 1])) {
      say(section, texts);
      texts = [];
      addChild(section, term.term, places).paragraphs.push(term.definition);
    } else {
      texts.push(text);
    }
  });
  say(section, texts);
}

/** Null when no cards are numbered. The number stands above every card or below it. */
function cardsByCounters(
  lines: readonly Line[],
  counters: ReadonlySet<string>,
): readonly Piece[] | null {
  const marks = lines.flatMap(({ text }, index) => (counters.has(text) ? [index] : []));
  const [first] = marks;
  const last = marks.at(-1);
  if (first === undefined || last === undefined) return null;
  const asLines = (part: readonly Line[]) =>
    part.filter(({ text }) => !counters.has(text)).map((line) => ({ line }));
  const between = marks.slice(1).map((end, index) => lines.slice((marks[index] ?? 0) + 1, end));
  const sizes = between.map(({ length }) => length);
  if (between.length === 0 || Math.min(...sizes) < 2) return asLines(lines);
  const most = Math.max(...sizes);
  const [above, below] = [lines.slice(0, first), lines.slice(last + 1)];
  const asCard = (group: readonly Line[]): readonly Piece[] =>
    group[0] !== undefined && canStart(group[0].text) ? [{ card: group }] : asLines(group);
  const top = above.findLastIndex(({ text }) => isLabel(text));
  const isBelow = top !== -1 && top < above.length - 1 && above.length - top <= most;
  if (isBelow) {
    return [
      ...asLines(above.slice(0, top)),
      ...[above.slice(top), ...between].flatMap(asCard),
      ...asLines(below),
    ];
  }
  return [
    ...asLines(above),
    ...[...between, below.slice(0, most)].flatMap(asCard),
    ...asLines(below.slice(most)),
  ];
}

/** On a page whose text stands in boxes, a box with a title of its own is a card. */
function cardsByShape(lines: readonly Line[]): readonly Piece[] {
  const boxes: Line[][] = [];
  for (const line of lines) {
    if (line.isApart || boxes.length === 0) boxes.push([line]);
    else boxes.at(-1)?.push(line);
  }
  const isCard = boxes.map(([title, second, third]) => {
    if (title === undefined || second === undefined || !canStart(title.text)) return false;
    if (isWrapped(title.text, second.text)) return false;
    return third !== undefined || !isLabel(second.text);
  });
  if (isCard.filter(Boolean).length < 2) return cardsInOrder(lines);
  const pieces: Piece[] = [];
  let others: Line[] = [];
  boxes.forEach((box, index) => {
    if (!isCard[index]) {
      others.push(...box);
      return;
    }
    pieces.push(...cardsInOrder(others), { card: box });
    others = [];
  });
  return [...withLastCut(pieces), ...cardsInOrder(others)];
}

/** What stands below the last box without a title of its own may be about all of them. */
function withLastCut(pieces: readonly Piece[]): readonly Piece[] {
  const cards = pieces.flatMap((piece) => ('card' in piece ? [piece.card] : []));
  const last = cards.at(-1) ?? [];
  const longest = Math.max(...cards.slice(0, -1).map(({ length }) => length));
  if (cards.length < 3 || last.length <= longest) return pieces;
  const rest = last.slice(longest).map((line) => ({ line }));
  return pieces.flatMap((piece) =>
    'card' in piece && piece.card === last ? [{ card: last.slice(0, longest) }, ...rest] : [piece],
  );
}

/** A long line that goes on with a small letter below it is a part of a sentence. */
const isWrapped = (text: string, next: string) =>
  text.split(' ').length > 5 && isLabel(text) && /^\p{Ll}/u.test(next);

/** Titles and explanations that take turns. */
function cardsInOrder(lines: readonly Line[]): readonly Piece[] {
  const isTerm = lines.map(({ text }) => isDashed(text));
  const isTitle = lines.map(({ text }, index) => {
    const isInList = isTerm[index] && (isTerm[index - 1] || isTerm[index + 1]);
    return isLabel(text) && !isInList && !isWrapped(text, lines[index + 1]?.text ?? '');
  });
  const lastTitle = isTitle.lastIndexOf(true);
  const pieces: Piece[] = [];
  /** How many lines the longest card has, to see where the last one ends. */
  let [count, longest] = [0, 0];
  let index = 0;
  for (let line = lines[index]; line !== undefined; line = lines[index]) {
    const size = cardAt(isTitle, index);
    if (size === 0) {
      pieces.push({ line });
      index += 1;
      continue;
    }
    const isLast = index + size > lastTitle;
    const isCut = count > 1 || (count === 1 && lines[index + longest]?.isApart === true);
    const length = isLast && isCut ? Math.min(size, longest) : size;
    pieces.push({ card: lines.slice(index, index + length) });
    count += 1;
    longest = Math.max(longest, length);
    index += length;
  }
  // One among many other lines is a coincidence, and a few long ones are the rows of a table.
  const size = pieces.reduce((sum, piece) => sum + ('card' in piece ? piece.card.length : 0), 0);
  const isTable = count < 3 && size > count * MAX_CARD_OF_FEW;
  if ((count === 1 && pieces.length > 3) || isTable) return lines.map((line) => ({ line }));
  return pieces;
}

const MAX_CARD = 4;
const MAX_CARD_OF_FEW = 5;

/** The number of lines in the card that starts here, or 0. */
function cardAt(isTitle: readonly boolean[], start: number): number {
  if (!isTitle[start] || isTitle[start + 1] === undefined) return 0;
  if (!isTitle[start + 1]) {
    if (isTitle[start - 1]) return 0;
    const next = isTitle.indexOf(true, start + 1);
    return (next === -1 ? isTitle.length : next) - start;
  }
  // More titles above one explanation are a card only when the same shape comes again.
  for (let size = 3; size <= MAX_CARD; size += 1) {
    const isSame = (from: number) =>
      Array.from({ length: size }).every(
        (_, step) =>
          isTitle[from + step] !== undefined && isTitle[from + step] === isTitle[start + step],
      );
    const isShape = isTitle[start + size - 1] === false && isTitle[start + size] !== false;
    if (isShape && (isSame(start + size) || isSame(start - size))) return size;
  }
  return 0;
}

interface Entry {
  readonly item: Item;
  readonly below: Entry[];
}

const kindOf = ({ mark, level }: Item) =>
  `${level} ${mark.replace(/\d+/, '1').replace(/^[a-z]/, 'a')}`;

/** An item with another mark than the one above it belongs to that one: "a." below "4)". */
function nested(items: readonly Item[]): readonly Entry[] {
  const top: Entry[] = [];
  let path: readonly Entry[] = [];
  for (const item of items) {
    const same = path.findIndex((entry) => kindOf(entry.item) === kindOf(item));
    path =
      same === -1 ? path.filter((entry) => entry.item.level <= item.level) : path.slice(0, same);
    const entry: Entry = { item, below: [] };
    (path.at(-1)?.below ?? top).push(entry);
    path = [...path, entry];
  }
  return top;
}

function addList(section: Growing, items: readonly Item[]) {
  addEntries(section, nested(items));
}

function addEntries(section: Growing, entries: readonly Entry[]) {
  const named = entries.map(nameOf);
  const count = named.filter((name) => name !== null).length;
  if (count < 2 || count < entries.length * 0.6) {
    sayList(section, entries.flatMap(linesOf));
    return;
  }
  const isIntroduced = section.paragraphs.at(-1)?.endsWith(':') ?? false;
  const lines = entries.flatMap((entry, index) => {
    const name = named[index];
    if (!name) return linesOf(entry);
    return isIntroduced ? [marked({ ...entry.item, text: name.name })] : [];
  });
  sayList(section, lines);
  entries.forEach((entry, index) => {
    const name = named[index];
    if (!name) return;
    const child = addChild(section, name.title, placesOf(entriesOf([entry])));
    if (name.definition !== '') child.paragraphs.push(name.definition);
    if (entry.below.length > 0) addEntries(child, entry.below);
  });
}

/** An item that can be a section: a term with its definition, or a short title of items below it. */
function nameOf({ item, below }: Entry) {
  const term = splitTerm(item.text);
  if (term !== null) return { name: term.term, title: term.term, definition: term.definition };
  const name = item.text.replace(/:$/, '');
  if (below.length === 0 || !isLabel(name)) return null;
  return { name, title: textOf({ ...item, text: name }), definition: '' };
}

const marked = ({ mark, text }: Item) => `${mark} ${text}`;

const linesOf = (entry: Entry): readonly string[] => entriesOf([entry]).map(marked);

function entriesOf(entries: readonly Entry[]): readonly Item[] {
  return entries.flatMap(({ item, below }) => [item, ...entriesOf(below)]);
}

const MAX_ROW_TITLE = 80;

/** A row about one thing becomes a section. A table that compares two things stays a text. */
function addTable(section: Growing, { rows, places }: Table) {
  const [header = [], ...others] = rows;
  const columns = rows.reduce((most, row) => Math.max(most, row.filter(hasText).length), 0);
  if (others.length === 0 || columns < 2) {
    const texts = rows.map((row) => row.filter(hasText).join(' | '));
    say(section, texts);
    return;
  }
  const cellsOf = (row: readonly string[], from: number) =>
    row
      .map((cell, column) => {
        const name = (header[column] ?? '').replace(/:$/, '');
        return hasText(name) && hasText(cell) ? `${name}: ${cell}` : cell;
      })
      .slice(from)
      .filter(hasText);
  // A form has columns that the student fills in.
  const sayUnused = (isNamed: boolean) => {
    const unused = header.filter((cell, column) => {
      const isUsed = (column > 0 || isNamed) && others.some((row) => hasText(row[column] ?? ''));
      return hasText(cell) && !isUsed;
    });
    if (unused.length > 0) section.paragraphs.push(unused.join(' | '));
  };
  if (!isAboutThings(others)) {
    section.paragraphs.push(others.map((row) => cellsOf(row, 0).join(' | ')).join('\n'));
    sayUnused(true);
    return;
  }
  const titles: string[] = [];
  const untitled: string[] = [];
  let parent = section;
  for (const row of others) {
    const [title = '', ...cells] = row;
    if (!/\p{L}/u.test(title)) {
      untitled.push(cellsOf(row, 0).join(' | '));
    } else if (cells.some(hasText)) {
      titles.push(title);
      addChild(parent, title, places).paragraphs.push(cellsOf(row, 1).join('\n'));
    } else {
      // A row with nothing but its first cell names the rows below it.
      parent = addChild(section, title, places);
    }
  }
  if (untitled.length > 0) section.paragraphs.push(untitled.join('\n'));
  sayUnused(titles.length > 0);
  const [name = ''] = header;
  if (hasText(name) && titles.length > 0) {
    section.paragraphs.push([`${name.replace(/:$/, '')}:`, ...titles].join('\n'));
  }
}

function isAboutThings(rows: readonly (readonly string[])[]): boolean {
  const lengthOf = (column: number) => {
    const cells = rows.map((row) => row[column] ?? '').filter(hasText);
    return cells.reduce((sum, { length }) => sum + length, 0) / Math.max(1, cells.length);
  };
  const isPair = rows.every((row) => row.slice(2).every((cell) => !hasText(cell)));
  return lengthOf(0) <= MAX_ROW_TITLE && (!isPair || lengthOf(0) < lengthOf(1) * 0.7);
}
