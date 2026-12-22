import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../testing/seeded-random';
import { chunkDocument } from './chunks';
import type { SourceDocument } from './source-document';

const documentOf = (...texts: readonly string[]): SourceDocument => ({
  name: 'a.pdf',
  format: 'pdf',
  pages: texts.map((text, index) => ({ number: index + 1, text })),
});
const chunksOf = (max: number, ...texts: readonly string[]) =>
  chunkDocument(documentOf(...texts), max);

it('joins short pages and says which ones', () => {
  expect(chunksOf(8, 'aaa', 'bbb', 'ccc', '', 'dd')).toEqual([
    { text: 'aaa\n\nbbb', firstPage: 1, lastPage: 2 },
    { text: 'ccc\n\ndd', firstPage: 3, lastPage: 5 },
  ]);
});

it('leaves out pages without text', () => {
  expect(chunksOf(10, ' ', 'a', '\n')).toEqual([{ text: 'a', firstPage: 2, lastPage: 2 }]);
  expect(chunksOf(10, '', ' ')).toEqual([]);
});

it('does not split a page that fits', () => {
  expect(chunksOf(9, 'aaaa', 'bb\n\ncc dd').map(({ text }) => text)).toEqual([
    'aaaa',
    'bb\n\ncc dd',
  ]);
});

describe('a page over the limit is split', () => {
  it.each([
    ['at a paragraph', 'aa bb.\ncc\n\ndd. ee', ['aa bb.\ncc', 'dd. ee']],
    ['at a line', 'aa. bb\ncc. dd ee', ['aa. bb', 'cc. dd ee']],
    ['at a sentence', 'aa bb. cc dd ee', ['aa bb.', 'cc dd ee']],
    ['at a word', 'aa bb cc dd ee', ['aa bb cc', 'dd ee']],
    ['inside a word', 'abcdefghijklmn', ['abcdefghij', 'klmn']],
    ['next to an emoji and not inside', 'abcdefghi🪙jk', ['abcdefghi', '🪙jk']],
  ])('%s', (_place, text, expected) => {
    expect(chunksOf(10, text).map((chunk) => chunk.text)).toEqual(expected);
  });
});

it('loses nothing, stays within the limit and always gives the same chunks', () => {
  const random = seededRandom(11);
  const pick = <T>(items: readonly T[]) => items[Math.floor(random() * items.length)] as T;
  const units = ['słowo', 'x²', '🪙', '. ', '\n', '\n\n', ' ', 'długiesłowobezprzerwy', '?!', '\t'];
  const visible = (text: string) => text.replace(/\s/g, '');
  for (let run = 0; run < 300; run += 1) {
    const texts = Array.from({ length: 1 + Math.floor(random() * 6) }, () =>
      Array.from({ length: Math.floor(random() * 60) }, () => pick(units)).join(''),
    );
    const max = 5 + Math.floor(random() * 80);
    const chunks = chunksOf(max, ...texts);
    expect(chunks).toEqual(chunksOf(max, ...texts));
    expect(chunks.every(({ text }) => text.length <= max && text.trim() !== '')).toBe(true);
    expect(visible(chunks.map(({ text }) => text).join(''))).toBe(visible(texts.join('')));
    for (const { text, firstPage, lastPage } of chunks) {
      const pages = visible(texts.slice(firstPage - 1, lastPage).join(''));
      expect(pages).toContain(visible(text));
    }
  }
});
