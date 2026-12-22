import { findPersonalData, normalize, TITLE_WORDS } from '../kb-contrib/personal-data';
import { findApiKeys } from '../redaction/redact-api-keys';

const ROLE = /^(?:prowadząc|wykładowc|lecturer|instructor)/i;

/**
 * Cuts e-mail addresses, phone numbers, API keys and lecturers out of texts that belong together. A
 * lecturer found with a title in one text is cut from all of them, also without the title.
 */
export function withoutPersonalData(texts: readonly string[]): readonly string[] {
  // A name in a title may run on to the next line, so the lines go first, each on its own.
  const lines = texts.map((text) => text.split('\n'));
  const names = lines.flat().flatMap(namesIn);
  const mentions = [...new Set(names.flatMap(mentionsOf))].map(
    (pattern) => new RegExp(pattern, 'giu'),
  );
  return lines.map((ofText) => {
    const text = ofText.map(cutPrivate).join('\n');
    const unnamed = mentions.reduce((rest, mention) => rest.replace(mention, ''), text);
    return cutPrivate(cutAcrossLines(unnamed.split('\n')).join('\n'));
  });
}

/** Finds a role on one line with its name on the next, and takes nothing of the line after that. */
function cutAcrossLines(lines: readonly string[]): readonly string[] {
  const rest: string[] = [];
  for (const line of lines) {
    const before = rest.pop();
    rest.push(...cutPrivate(before === undefined ? line : `${before}\n${line}`).split('\n'));
  }
  return rest;
}

/** Repeats, because two halves of a number can meet where something between them was cut. */
function cutPrivate(raw: string): string {
  let text = raw;
  for (let next = cutOnce(text); next !== text; next = cutOnce(text)) text = next;
  return text;
}

/**
 * The search needs normalized text, and normalizing turns x² into x2. So it runs on a normalized
 * copy, and only the characters behind a match leave the original.
 */
function cutOnce(raw: string): string {
  if (raw.trim() === '') return raw;
  const copy = normalize(raw);
  const matches = new Set([
    ...findPersonalData(copy).map(({ match }) => match),
    ...findApiKeys(copy),
  ]);
  if (matches.size === 0) return raw;
  const characters = raw.match(/\P{M}\p{M}*|\p{M}+/gu) ?? [];
  const parts = characters.map(normalize);
  const originOf = parts.flatMap((part, index) => Array.from({ length: part.length }, () => index));
  const searched = parts.join('');
  const cut = new Set<number | undefined>();
  for (const match of matches) {
    for (let at = searched.indexOf(match); at !== -1; at = searched.indexOf(match, at + 1)) {
      for (const origin of originOf.slice(at, at + match.length)) cut.add(origin);
    }
  }
  return characters.filter((_, index) => !cut.has(index)).join('');
}

/** The words of each lecturer's name in one line, without titles. */
function namesIn(line: string): string[][] {
  return findPersonalData(line).flatMap(({ rule, match }) => {
    if (rule !== 'lecturer') return [];
    const [name = ''] = /(?:\p{Lu}\p{L}+(?:-\p{Lu}\p{L}+)*\s*)+$/u.exec(match) ?? [];
    const words = name
      .split(/\s+/)
      .filter(
        (word) => word !== '' && !ROLE.test(word) && !TITLE_WORDS.includes(word.toLowerCase()),
      );
    return words.length < 2 ? [] : [words];
  });
}

/** "Jan Maria Kowalski" is also "Jan Kowalski", and the third word may not be a name at all. */
function mentionsOf([first = '', ...others]: readonly string[]): string[] {
  return others
    .slice(0, 2)
    .map(
      (last) =>
        `(?<!\\p{L})${inflected(first)}\\s{1,5}(?:\\p{L}{1,30}\\s{1,5})?${inflected(last)}(?![\\p{L}-])`,
    );
}

/** Polish names change their endings: Anna Nowak, Annie Nowak, Jana Kowalskiego. */
function inflected(word: string): string {
  const stem = word.replace(/[aeiouyąęó]+$/iu, '');
  return stem.length < 3 ? word : `${stem}\\p{L}{0,4}`;
}
