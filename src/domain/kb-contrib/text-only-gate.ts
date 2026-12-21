import { parseJson } from '../decoding/json';
import type { Finding } from './finding';
import { jsonStrings } from './json';
import type { KbFile } from './kb-file';

const MAX_JSON_BYTES = 256 * 1024;
const TEXT_EXTENSIONS = ['.json', '.md', '.ts', '.yml', '.yaml'];
const TEXT_FILE_NAMES = ['LICENSE', 'CODEOWNERS', '.gitignore'];

/** Gate 4: only text files, and only JSON next to the content, because it has to name its source. */
export function checkTextOnly(files: readonly KbFile[]): readonly Finding[] {
  return files.flatMap((file) => {
    const problem = inspect(file);
    return problem === null ? [] : [{ gate: 4, file: file.path, ...problem }];
  });
}

function inspect({ path, text }: KbFile): Pick<Finding, 'path' | 'code' | 'detail'> | null {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const extension = /[^/](\.[^./]*)$/.exec(name)?.[1]?.toLowerCase() ?? '';
  const isJson = extension === '.json';
  const isText = TEXT_EXTENSIONS.includes(extension) || TEXT_FILE_NAMES.includes(name);
  const needsSource = path.startsWith('subjects/') && path !== 'subjects/README.md';
  if (!isText || (needsSource && !isJson)) {
    return { path: '', code: 'forbidden-format', detail: extension === '' ? name : extension };
  }
  const size = utf8Length(text);
  if (isJson && size > MAX_JSON_BYTES) return { path: '', code: 'too-large', detail: `${size}` };
  if (/\p{Surrogate}/u.test(text)) return { path: '', code: 'not-utf8', detail: null };
  const control = [...text].find((character) => character < ' ' && !'\t\n\r'.includes(character));
  if (control !== undefined) {
    const digits = control.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0');
    return { path: '', code: 'control-character', detail: `U+${digits}` };
  }
  if (text.startsWith('%PDF-')) return { path: '', code: 'renamed-pdf', detail: null };
  const document = isJson ? parseJson(text) : undefined;
  const strings = document === undefined ? [{ path: '', text }] : jsonStrings(document);
  const embedded = strings.find((part) => /data:[\w.+/-]+(?:;[\w=.-]+)*;base64,/i.test(part.text));
  return embedded === undefined
    ? null
    : { path: embedded.path, code: 'embedded-file', detail: null };
}

function utf8Length(text: string): number {
  let bytes = 0;
  for (const character of text) {
    const point = character.codePointAt(0) ?? 0;
    if (point < 0x80) bytes += 1;
    else if (point < 0x800) bytes += 2;
    else if (point < 0x10000) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}
