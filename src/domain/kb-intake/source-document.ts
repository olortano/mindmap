import {
  decode,
  integer,
  list,
  nullable,
  object,
  oneOf,
  refine,
  string,
} from '../decoding/decoder';
import { withoutPersonalData } from './personal-data';

/** The text of course material, free of personal data, API keys and embedded files. */
export interface SourceDocument {
  readonly name: string;
  readonly format: 'pdf' | 'pptx' | 'markdown' | 'text' | 'transcript';
  readonly pages: readonly SourcePage[];
}

export interface SourcePage {
  /** Counts from 1. */
  readonly number: number;
  readonly text: string;
}

const EXTRACTION_FAILURES = [
  'unsupported-format',
  'too-large',
  'too-many-pages',
  'encrypted',
  'scanned',
  'no-text',
  'damaged',
  'too-slow',
  'unreadable',
] as const;

export interface SourceFailure {
  readonly code: (typeof EXTRACTION_FAILURES)[number] | 'too-much-text';
  /** Megabytes in the file or after unpacking, pages, seconds or characters, depending on the code. */
  readonly limit: number | null;
}

export type SourceResult =
  | { readonly ok: true; readonly document: SourceDocument }
  | { readonly ok: false; readonly failure: SourceFailure };

export const MAX_CHARACTERS = 400_000;

export const sourcePages = list(
  object<SourcePage>({ number: integer((value) => value >= 1), text: string() }),
  { min: 1, uniqueBy: ['number'] },
);

const extracted = object<SourceDocument>({
  name: string(/\S/),
  format: oneOf(['pdf', 'pptx', 'markdown', 'text']),
  pages: sourcePages,
});

const LIMITED: readonly SourceFailure['code'][] = ['too-large', 'too-many-pages', 'too-slow'];

const extractionFailure = refine(
  object<SourceFailure>({
    code: oneOf(EXTRACTION_FAILURES),
    limit: nullable(integer((value) => value > 0)),
  }),
  ({ code, limit }) =>
    LIMITED.includes(code) === (limit !== null) ? [] : [{ path: 'limit', code: 'out-of-range' }],
);

const UNREADABLE: SourceFailure = { code: 'unreadable', limit: null };

/** Reads what `extract_document` resolves to. Null when the student closed the dialog. */
export function readExtraction(data: unknown): SourceResult | null {
  if (data === null) return null;
  const result = decode(extracted, data);
  return result.ok ? prepare(result.value) : { ok: false, failure: UNREADABLE };
}

/** Reads what `extract_document` rejects with. */
export function readExtractionFailure(error: unknown): SourceFailure {
  const result = decode(extractionFailure, error);
  return result.ok ? result.value : UNREADABLE;
}

export function pastedTranscript(pasted: string): SourceResult {
  const text = withoutTimeMarks(pasted.replace(/\r\n?/g, '\n').replace(/\p{Surrogate}/gu, ''));
  return prepare({ name: 'transcript', format: 'transcript', pages: [{ number: 1, text }] });
}

const TIME = '(?:\\d{1,3}:)?[0-5]?\\d:[0-5]\\d(?:[.,]\\d{1,3})?';
const TIME_MARKS = [
  /^\uFEFF?WEBVTT.*$/gm,
  // The line of a subtitle with its times, and the line above it with its number.
  new RegExp(`^(?:\\d+[ \\t]*\\n)?[ \\t]*${TIME}[ \\t]*-->[ \\t]*${TIME}.*$`, 'gm'),
  new RegExp(`\\[${TIME}\\]|<${TIME}>`, 'g'),
  new RegExp(`^[ \\t]*\\(?${TIME}\\)?[ \\t]*$`, 'gm'),
  // "12:30 przerwa" may be part of a schedule. A time with seconds is a mark.
  /^[ \t]*\(?\d{1,3}:[0-5]\d:[0-5]\d(?:[.,]\d{1,3})?\)?(?=\s)/gm,
];

export function withoutTimeMarks(text: string): string {
  return TIME_MARKS.reduce((rest, mark) => rest.replace(mark, ''), text)
    .replace(/^[ \t]+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function prepare(document: SourceDocument): SourceResult {
  const texts = document.pages.map(({ text }) => withoutEmbeddedFiles(text));
  if (texts.reduce((sum, { length }) => sum + length, 0) > MAX_CHARACTERS) {
    return { ok: false, failure: { code: 'too-much-text', limit: MAX_CHARACTERS } };
  }
  const safe = withoutPersonalData(texts);
  if (safe.every((text) => text.trim() === '')) {
    return { ok: false, failure: { code: 'no-text', limit: null } };
  }
  const pages = document.pages.map(({ number }, index) => ({ number, text: safe[index] ?? '' }));
  return { ok: true, document: { ...document, pages } };
}

/** An image inside Markdown. Its data may go on over several lines of one length. */
function withoutEmbeddedFiles(text: string): string {
  return text.replace(
    /data:[\w.+/-]*(?:;[\w=.-]+)*;base64,[\w+/=%-]*(?:\s*\n[ \t]*[\w+/-]{40,}={0,2})*(?:\s*\n[ \t]*[\w+/-]+={1,2})?/gi,
    '',
  );
}
