import { cutPlace, endsSentence } from '../course/sections';

export const MAX_REFERENCE = 1200;

/** What the student compares an answer with. A long text ends after a sentence, if it can. */
export function referenceOf(text: string): string {
  // The points of a slide end with it.
  const whole = text.trim().replace(/\s*;$/, '');
  if (whole.length <= MAX_REFERENCE) return whole;
  const start = whole.slice(0, cutPlace(whole, MAX_REFERENCE)).trim();
  return endsSentence(start) ? start : `${start}…`;
}
