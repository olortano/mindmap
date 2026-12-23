import { hasText } from '../course/sections';
import { chunkDocument } from '../kb-intake/chunks';
import { redactApiKeys } from '../redaction/redact-api-keys';
import type { Passage } from './passages';
import { describePassage } from './prompts';

/** Keeps a reply short enough to arrive whole. */
const MAX_BATCH = 8;
const MAX_PART = 2000;

/**
 * Splits what is too long for one place in a request, so that nothing is cut off unseen. `maxCharacters`
 * is for all passages of a request. The first parts of all passages come before all second ones.
 */
export function passageParts(
  passages: readonly Passage[],
  maxCharacters: number,
): readonly Passage[] {
  const maxPart = Math.min(MAX_PART, Math.floor(maxCharacters / 4));
  return passages
    .flatMap((passage) => {
      // Before the split, because half a key does not look like one.
      const text = redactApiKeys(passage.text);
      return chunkDocument({ pages: [{ number: 1, text }] }, maxPart)
        .filter((part) => hasText(part.text))
        .map((part, round) => ({
          round,
          // The question of a flashcard would be asked again about each part.
          part: { ...passage, text: part.text, question: round === 0 ? passage.question : null },
        }));
    })
    .sort((a, b) => a.round - b.round)
    .map(({ part }) => part);
}

/** One request each. Takes the parts from `passageParts` with the same `maxCharacters`, in order. */
export function questionBatches(
  parts: readonly Passage[],
  maxCharacters: number,
): readonly (readonly Passage[])[] {
  const batches: Passage[][] = [];
  let room = 0;
  for (const part of parts) {
    const length = describePassage(part, 1).length + 1;
    const last = batches.at(-1);
    if (last !== undefined && last.length < MAX_BATCH && length <= room) {
      last.push(part);
      room -= length;
    } else {
      batches.push([part]);
      room = maxCharacters - length;
    }
  }
  return batches;
}
