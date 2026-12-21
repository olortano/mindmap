import { at } from '../domain/decoding/json';
import { failed, GithubStop } from './failure';

/**
 * Reads one text of a reply. The pattern has to cover the whole text: it goes into the address of
 * the next request or to the student, and a hostile reply could hold the token instead.
 */
export function textIn(reply: unknown, pattern: RegExp, ...path: (string | number)[]): string {
  const value = at(reply, ...path);
  if (typeof value === 'string' && pattern.test(value)) return value;
  throw new GithubStop(failed('bad-response'));
}

export function shaIn(reply: unknown, ...path: (string | number)[]): string {
  return textIn(reply, /^[0-9a-f]{40}$/, ...path);
}
