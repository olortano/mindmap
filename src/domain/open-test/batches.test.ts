import { describe, expect, it } from 'vitest';
import { passageParts, questionBatches } from './batches';
import type { Passage } from './passages';
import { buildQuestionsPrompt } from './prompts';

const passage = (about: string, change: Partial<Passage> = {}): Passage => ({
  about,
  kind: 'topic',
  text: `Tekst o ${about}.`,
  terms: [],
  question: null,
  ...change,
});
const sentences = (count: number, about = 'mówi') =>
  Array.from({ length: count }, (_, index) => `Zdanie ${index} ${about} o cenie.`).join(' ');
const words = (text: string) => text.split(/\s+/).join(' ');

/** What is sent between the tags of the passages. */
function sentIn(batch: readonly Passage[]): string {
  const prompt = buildQuestionsPrompt({ title: 'x', passages: batch, earlier: [], locale: 'pl' });
  const text = prompt.messages.map((message) => message.text).join();
  return text.slice(text.indexOf('<passages>\n') + 11, text.indexOf('\n</passages>'));
}

describe('the parts of long passages', () => {
  it('leave a short passage as it is', () => {
    const short = [passage('Popyt', { terms: ['cena'], question: 'Czym jest popyt?' })];
    expect(passageParts(short, 4000)).toEqual(short);
  });

  it.each([
    [4000, 1000],
    [12_000, 2000],
  ])('hold the whole text for requests of %i characters', (maxCharacters, maxPart) => {
    const text = sentences(200);
    const parts = passageParts([passage('Popyt', { text, terms: ['cena'] })], maxCharacters);
    expect(parts.length).toBeGreaterThan(1);
    expect(Math.max(...parts.map((part) => part.text.length))).toBeLessThanOrEqual(maxPart);
    expect(words(parts.map((part) => part.text).join(' '))).toBe(text);
    expect(parts.every(({ about, terms }) => about === 'Popyt' && terms[0] === 'cena')).toBe(true);
  });

  it('come after the first parts of all others, and repeat no flashcard', () => {
    const parts = passageParts(
      [
        passage('A', { text: sentences(60), question: 'Czym jest A?' }),
        passage('B', { text: sentences(60) }),
        passage('C'),
      ],
      4000,
    );
    expect(parts.map(({ about }) => about)).toEqual(['A', 'B', 'C', 'A', 'B']);
    expect(parts.map(({ question }) => question)).toEqual(['Czym jest A?', null, null, null, null]);
  });
});

describe('the batches', () => {
  it('hold at most eight passages, in order', () => {
    const parts = Array.from({ length: 19 }, (_, index) => passage(`Dział ${index}`));
    const batches = questionBatches(parts, 12_000);
    expect(batches.map(({ length }) => length)).toEqual([8, 8, 3]);
    expect(batches.flat()).toEqual(parts);
    expect(questionBatches([], 12_000)).toEqual([]);
  });

  it.each([4000, 12_000])('fit into %i characters and lose nothing', (maxCharacters) => {
    const long = Array.from({ length: 6 }, (_, index) =>
      passage(`Dział ${index}`, {
        text: sentences(20 + 30 * index, `w dziale ${index}`),
        terms: ['cena'],
      }),
    );
    const parts = passageParts(long, maxCharacters);
    const batches = questionBatches(parts, maxCharacters);
    const sent = batches.map(sentIn);
    expect(batches.length).toBeGreaterThan(1);
    expect(Math.max(...sent.map(({ length }) => length))).toBeLessThanOrEqual(maxCharacters);
    expect(batches.flat()).toEqual(parts);
    const all = sent.join('\n');
    for (const { text } of parts) expect(all).toContain(text);
  });
});
