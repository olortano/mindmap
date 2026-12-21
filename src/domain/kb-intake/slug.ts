import { fold } from '../knowledge/fold';
import { redactApiKeys } from '../redaction/redact-api-keys';

const MAX_LENGTH = 64;

/** An id of mindmap-kb made from any text. Empty when the text has no Latin letter and no digit. */
export function toSlug(text: string): string {
  const slug = shortened(
    fold(text)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-/, ''),
    MAX_LENGTH,
  );
  // "sk-learn-linear-regression-2" looks like an API key, and the storage would refuse it.
  return redactApiKeys(slug) === slug ? slug : slug.replaceAll('-', '');
}

/** The id itself, or the first of id-2, id-3 and so on that is free. */
export function freeId(id: string, isTaken: (candidate: string) => boolean): string {
  let candidate = id;
  for (let count = 2; isTaken(candidate); count += 1) {
    const suffix = `-${count}`;
    candidate = shortened(id, MAX_LENGTH - suffix.length) + suffix;
  }
  return candidate;
}

function shortened(id: string, length: number): string {
  return id.slice(0, length).replace(/-$/, '');
}
