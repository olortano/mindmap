import {
  type Decoder,
  decode,
  integer,
  list,
  object,
  oneOf,
  string,
} from '../domain/decoding/decoder';
import { at } from '../domain/decoding/json';
import type { DroppedFile } from './use-dropped-file';

/** A plan of a whole degree is far below both. */
export const MAX_TEXT_BYTES = 512 * 1024;
export const MAX_LINES = 500;

export type TextRefusal = 'not-text' | 'empty' | 'too-large' | 'too-many-lines' | 'unreadable';

export type TextFile =
  | { readonly ok: true; readonly name: string; readonly text: string }
  | { readonly ok: false; readonly refusal: TextRefusal };

interface Extracted {
  readonly name: string;
  readonly format: 'pdf' | 'pptx' | 'markdown' | 'text';
  readonly pages: readonly { readonly number: number; readonly text: string }[];
}

const extracted: Decoder<Extracted> = object<Extracted>({
  name: string(/\S/),
  format: oneOf(['pdf', 'pptx', 'markdown', 'text']),
  pages: list(object({ number: integer((value) => value >= 1), text: string() }), { min: 1 }),
});

/**
 * Reads what `extractDocument` resolves to. `readExtraction` is for study material: it takes out
 * personal data and time marks, which can be a part of a deadline. Null when the dialog was closed.
 */
export function readTextFile(data: unknown): TextFile | null {
  if (data === null) return null;
  const result = decode(extracted, data);
  if (!result.ok) return refused('unreadable');
  const { name, format, pages } = result.value;
  if (format !== 'text') return refused('not-text');
  const text = pages.map((page) => page.text).join('\n');
  if (new TextEncoder().encode(text).length > MAX_TEXT_BYTES) return refused('too-large');
  const lines = text.split(/[\r\n]+/).filter((line) => line.trim() !== '').length;
  if (lines === 0) return refused('empty');
  return lines > MAX_LINES ? refused('too-many-lines') : { ok: true, name, text };
}

/** The open dialog offers other documents too, and some codes come only from those. */
const REFUSALS: Readonly<Record<string, TextRefusal>> = {
  'no-text': 'empty',
  'too-large': 'too-large',
  'unsupported-format': 'not-text',
  'too-many-pages': 'not-text',
  encrypted: 'not-text',
  scanned: 'not-text',
};

/** Reads what `extractDocument` rejects with. */
export function readTextFailure(error: unknown): TextRefusal {
  const code = at(error, 'code');
  return (typeof code === 'string' ? REFUSALS[code] : undefined) ?? 'unreadable';
}

function refused(refusal: TextRefusal): TextFile {
  return { ok: false, refusal };
}

/**
 * The calendar takes text files, also those it refuses. Everything else is study material, whatever
 * screen it was dropped on.
 */
export function receiverOf(file: DroppedFile, screen: string): 'calendar' | 'studio' {
  if (screen !== 'calendar') return 'studio';
  const isText = file.ok
    ? at(file.data, 'format') === 'text'
    : ['no-text', 'too-large'].includes(String(at(file.error, 'code')));
  return isText ? 'calendar' : 'studio';
}
