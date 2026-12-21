import { parseJson } from '../decoding/json';
import type { Finding, PrivateDataCode } from './finding';
import { type JsonString, jsonStrings } from './json';
import type { KbFile } from './kb-file';
import { findPersonalData, hasSecret, maskPersonalData } from './personal-data';

interface Found {
  readonly path: string;
  readonly code: PrivateDataCode;
  readonly match: string;
  readonly detail: string | null;
}

/** Gate 3: no emails, phone numbers, lecturer names or API keys, file names included. */
export function checkPrivacy(files: readonly KbFile[]): readonly Finding[] {
  return files.flatMap((file) =>
    scanFile(file).map(({ path, code, detail }) => ({
      gate: 3,
      file: file.path,
      path,
      code,
      detail,
    })),
  );
}

function scanFile({ path, text }: KbFile): readonly Found[] {
  const isJson = path.toLowerCase().endsWith('.json');
  const strings = isJson ? jsonStrings(parseJson(text)) : [];
  const decoded = [{ path: '', text: path }, ...strings].flatMap(scan);
  // The raw text has more than the strings: numbers, and the first of two equal fields, which
  // JSON.parse drops.
  const raw = scan({ path: '', text }).filter(({ code, match }) =>
    decoded.every(
      (other) =>
        other.code !== code || !(other.match.includes(match) || match.includes(other.match)),
    ),
  );
  return [...decoded, ...raw];
}

function scan({ path, text }: JsonString): readonly Found[] {
  const personal = findPersonalData(text).map((found) => ({
    path,
    code: found.rule,
    match: found.match,
    detail: maskPersonalData(found),
  }));
  return hasSecret(text)
    ? [...personal, { path, code: 'secret', match: '', detail: null }]
    : personal;
}
