import { chunkDocument } from '../kb-intake/chunks';
import { isTimedTranscript } from './material';
import { type MaterialPart, type Place, partsOf } from './place';
import { hasText, sentenceEnds } from './sections';
import type { TopicFile } from './topic';

export interface KeyedPart extends MaterialPart {
  /** What the model gives as the source: "S5", or "F2-S5" with several files. One for each place. */
  readonly key: string;
  readonly isSpeech: boolean;
}

export type MapRequestParts = readonly KeyedPart[];

/** Keeps parts whole, unless one is over the limit by itself. Without text there are no requests. */
export function requestsOf(
  files: readonly TopicFile[],
  maxCharacters: number,
): readonly MapRequestParts[] {
  const parts = files.flatMap((file, index) =>
    partsOf(file)
      .filter(({ title, text }) => hasText(`${title ?? ''}${text}`))
      .map((part) => ({
        ...part,
        key: keyOf(part.place, index + 1, files.length > 1),
        isSpeech: isTimedTranscript(file),
      })),
  );
  const requests: KeyedPart[][] = [];
  for (const part of parts.flatMap((whole) => splitPart(whole, maxCharacters))) {
    const last = requests.at(-1);
    if (last !== undefined && sizeOf(last) + sizeOf([part]) <= maxCharacters) last.push(part);
    else requests.push([part]);
  }
  return requests;
}

function keyOf(place: Place, fileNumber: number, namesFile: boolean): string {
  if (place.kind === 'file') return `F${fileNumber}`;
  const key = `${place.kind === 'slide' ? 'S' : 'P'}${place.number}`;
  return namesFile ? `F${fileNumber}-${key}` : key;
}

/** Below this a cut-off answer is the fault of the model and not of the length of the text. */
const MIN_SPLIT = 400;

/** The same material as two or three smaller requests. Null when it cannot get smaller. */
export function halvesOf(parts: MapRequestParts): readonly MapRequestParts[] | null {
  const [part] = parts;
  if (parts.length > 1) {
    const half = sizeOf(parts) / 2;
    const first = parts.findIndex((_, index) => sizeOf(parts.slice(0, index + 1)) >= half) + 1;
    const cut = Math.min(first, parts.length - 1);
    return [parts.slice(0, cut), parts.slice(cut)];
  }
  if (part === undefined || part.text.length < MIN_SPLIT) return null;
  return splitPart(part, Math.ceil(part.text.length / 2)).map((piece) => [piece]);
}

function sizeOf(parts: MapRequestParts): number {
  return parts.reduce((sum, { title, text }) => sum + (title?.length ?? 0) + text.length, 0);
}

function splitPart(part: KeyedPart, maxCharacters: number): readonly KeyedPart[] {
  if (part.text.length <= maxCharacters) return [part];
  const pieces = chunkDocument({ pages: [{ number: 1, text: part.text }] }, maxCharacters);
  return pieces.map(({ text }, index) => ({
    ...part,
    title: index === 0 ? part.title : null,
    text,
  }));
}

/** A line this long in a PDF was probably broken for lack of room. */
const WRAPPED_LINE = /(?<=[^\n]{44}[^\n.!?:;])\n(?=\p{Ll})/gu;

/** One sentence on each line, so that a condition in the middle of a paragraph counts by itself. */
export function inSentences(part: KeyedPart): MaterialPart {
  const { place, text, isSpeech } = part;
  const joined = isSpeech
    ? text.replace(/\s+/g, ' ')
    : place.kind === 'page'
      ? text.replace(WRAPPED_LINE, ' ')
      : text;
  const sentences = joined.split('\n').flatMap((line) => {
    const cuts = [0, ...sentenceEnds(line), line.length];
    return cuts.slice(1).map((end, index) => line.slice(cuts[index], end).trim());
  });
  return { place, title: null, text: sentences.join('\n') };
}
