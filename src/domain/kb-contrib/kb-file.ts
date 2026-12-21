/** One text file of olortano/mindmap-kb. */
export interface KbFile {
  /** From the root of the repository, for example `subjects/statistics/glossary.json`. */
  readonly path: string;
  readonly text: string;
}

export const KB_SCHEMA_VERSION = 1;

export function subjectFolder(subjectId: string): string {
  return `subjects/${subjectId}/`;
}

/** Texts in two languages that every file of mindmap-kb keeps on one line, whatever their length. */
const ALWAYS_INLINE: ReadonlySet<string> = new Set(['label', 'term']);
const MAX_INLINE_WIDTH = 110;

/**
 * Writes JSON the way the files of mindmap-kb are written, so a pull request shows only the lines
 * that it adds.
 */
export function formatKbJson(document: unknown): string {
  return `${write(document, '', 0, '')}\n`;
}

function write(value: unknown, indent: string, column: number, key: string): string {
  if (typeof value !== 'object' || value === null) return JSON.stringify(value);
  const inline = writeInline(value);
  const isShort = column + inline.length <= MAX_INLINE_WIDTH && !('note' in value);
  if (holdsOnlyPlainValues(value) && (ALWAYS_INLINE.has(key) || isShort)) return inline;
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    const items = value.map((item) => inner + write(item, inner, inner.length, ''));
    return `[\n${items.join(',\n')}\n${indent}]`;
  }
  const fields = Object.entries(value).map(([name, item]) => {
    const start = `${inner}${JSON.stringify(name)}: `;
    return start + write(item, inner, start.length, name);
  });
  return `{\n${fields.join(',\n')}\n${indent}}`;
}

function writeInline(value: object): string {
  if (Array.isArray(value)) return `[${value.map((item) => JSON.stringify(item)).join(', ')}]`;
  const fields = Object.entries(value).map(
    ([name, item]) => `${JSON.stringify(name)}: ${JSON.stringify(item)}`,
  );
  return `{ ${fields.join(', ')} }`;
}

function holdsOnlyPlainValues(value: object): boolean {
  return Object.values(value).every((item) => typeof item !== 'object' || item === null);
}
