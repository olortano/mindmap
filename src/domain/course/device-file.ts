import { bodyOf } from './device-body';
import { readMarkdown } from './device-markdown';
import { isDeck, readDocument, readSlidePage, readSlideText } from './device-pages';
import { inParts, titleOf } from './device-speech';
import { isTimedTranscript } from './material';
import { type MaterialPart, partsOf } from './place';
import { type Block, type Content, hasText, type Line, readable, type Section } from './sections';
import { readDeck } from './slide-deck';
import type { TopicFile } from './topic';

/** The text of a file as a tree, nested by what the author wrote. */
export function readFile(file: TopicFile): Content {
  const parts = partsOf(file).map((part) => ({ ...part, text: readable(part.text) }));
  if (file.format === 'pptx') return deckOf(parts, readSlideText);
  if (file.format === 'pdf') {
    return isDeck(parts) ? deckOf(parts, readSlidePage) : documentOf(readDocument(parts));
  }
  if (parts.some(({ place }) => place.kind === 'slide')) {
    return deckOf(parts, ({ place, text }) => readMarkdown(text, place));
  }
  if (isTimedTranscript(file)) return inParts(parts.map(speechOf));
  return documentOf(
    file.format === 'text'
      ? readDocument(parts)
      : parts.flatMap(({ place, text }) => readMarkdown(text, place)),
  );
}

export function isEmpty({ paragraphs, children }: Content): boolean {
  return paragraphs.length === 0 && children.length === 0;
}

function deckOf(
  parts: readonly MaterialPart[],
  read: (part: MaterialPart) => readonly Block[],
): Content {
  return readDeck(parts.map((part) => ({ ...part, blocks: read(part) })));
}

/** Its lines end where the subtitle was full, so they say nothing about structure. */
function speechOf({ place, text }: MaterialPart) {
  const lines = text.split('\n').map((line) => line.trim().replace(/\s+/g, ' '));
  return { text: lines.filter(hasText).join(' '), places: [place] };
}

/** Longer than this, a text without headings needs parts, or the map would be one node. */
const LONG_TEXT = 700;
/** Shorter paragraphs are the lines of a list. */
const PROSE = 250;
/** Longer ones hold more than one thing. */
const LONG_PARAGRAPH = 2500;

function documentOf(blocks: readonly Block[]): Content {
  const content = bodyOf(blocks, false);
  if (content.children.length > 0) return content;
  const lines = blocks.filter((block) => block.kind === 'line');
  const size = lines.reduce((sum, { text }) => sum + text.length, 0);
  const isProse = lines.length === blocks.length && size >= lines.length * PROSE;
  if (!isProse || size <= LONG_TEXT) return content;
  const isParted = lines.length > 1 && lines.every(({ text }) => text.length <= LONG_PARAGRAPH);
  return isParted ? { ...content, paragraphs: [], children: lines.map(toPart) } : inParts(lines);
}

const toPart = ({ text, places }: Line): Section => ({
  title: titleOf(text),
  places,
  paragraphs: [text],
  children: [],
});
