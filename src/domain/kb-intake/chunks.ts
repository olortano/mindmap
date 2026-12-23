import type { SourceDocument } from './source-document';

/** A piece of a document small enough for one request. */
export interface Chunk {
  readonly text: string;
  readonly firstPage: number;
  readonly lastPage: number;
}

const PAGE_BREAK = '\n\n';

/** Where a page may be cut, the best place first: paragraph, line, sentence, word. */
const CUTS = [/(?<=\n[ \t]*\n)/, /(?<=\n)/, /(?<=[.!?…]\s)/, /(?<=\s)/];

/** Keeps pages whole, unless one is over the limit by itself. The same document gives the same chunks. */
export function chunkDocument(
  { pages }: Pick<SourceDocument, 'pages'>,
  maxCharacters: number,
): readonly Chunk[] {
  const chunks: Chunk[] = [];
  for (const { number, text } of pages) {
    for (const piece of splitText(text.trim(), maxCharacters, CUTS)) {
      const part = piece.trim();
      const last = chunks.at(-1);
      if (part === '') continue;
      if (last && last.text.length + PAGE_BREAK.length + part.length <= maxCharacters) {
        chunks[chunks.length - 1] = {
          ...last,
          text: last.text + PAGE_BREAK + part,
          lastPage: number,
        };
      } else {
        chunks.push({ text: part, firstPage: number, lastPage: number });
      }
    }
  }
  return chunks;
}

function splitText(text: string, max: number, [cut, ...finerCuts]: readonly RegExp[]): string[] {
  if (text.length <= max) return [text];
  const parts =
    cut === undefined
      ? [...text]
      : text.split(cut).flatMap((part) => splitText(part, max, finerCuts));
  const joined: string[] = [];
  for (const part of parts) {
    const last = joined.at(-1);
    if (last !== undefined && last.length + part.length <= max) joined[joined.length - 1] += part;
    else joined.push(part);
  }
  return joined;
}
