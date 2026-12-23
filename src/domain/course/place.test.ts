import { describe, expect, it } from 'vitest';
import { type Place, partsOf, placeText } from './place';
import type { TopicFile } from './topic';

const file = (format: TopicFile['format'], ...texts: readonly string[]): TopicFile => ({
  name: 'wyklad',
  format,
  pages: texts.map((text, index) => ({ number: index + 1, text })),
  addedAt: 1,
});

describe('the parts of a file', () => {
  it('finds the slides of a presentation that was saved as one text', () => {
    const text =
      '## Slajd 1: Popyt\n\nMaleje z ceną.\n\n## Slajd 3:\n\nPodaż\n\n### Slajd 4 – Równowaga\n\nCena 5 zł.';
    expect(partsOf(file('markdown', text))).toEqual([
      {
        place: { kind: 'slide', file: 'wyklad', number: 1 },
        title: 'Popyt',
        text: 'Maleje z ceną.',
      },
      { place: { kind: 'slide', file: 'wyklad', number: 3 }, title: null, text: 'Podaż' },
      {
        place: { kind: 'slide', file: 'wyklad', number: 4 },
        title: 'Równowaga',
        text: 'Cena 5 zł.',
      },
    ]);
  });

  it('takes the pages of a PDF, the slides of a PPTX and notes as a whole', () => {
    expect(partsOf(file('pdf', 'A', 'B')).map(({ place }) => place)).toEqual([
      { kind: 'page', file: 'wyklad', number: 1 },
      { kind: 'page', file: 'wyklad', number: 2 },
    ]);
    expect(partsOf(file('pptx', 'A'))[0]?.place).toEqual({
      kind: 'slide',
      file: 'wyklad',
      number: 1,
    });
    expect(partsOf(file('markdown', '# Popyt\n\nSlajd 5 mówi o cenie.'))).toEqual([
      {
        place: { kind: 'file', file: 'wyklad' },
        title: null,
        text: '# Popyt\n\nSlajd 5 mówi o cenie.',
      },
    ]);
  });
});

it.each<[readonly Place[], boolean, string, string]>([
  [[{ kind: 'slide', file: 'a.pptx', number: 5 }], false, 'slajd 5', 'slide 5'],
  [
    [7, 5, 6, 15, 5].map((number) => ({ kind: 'slide' as const, file: 'a.pptx', number })),
    false,
    'slajdy 5–7, 15',
    'slides 5–7, 15',
  ],
  [
    [
      { kind: 'page', file: 'a.pdf', number: 2 },
      { kind: 'file', file: 'b.md' },
    ],
    true,
    'a.pdf, strona 2; b.md',
    'a.pdf, page 2; b.md',
  ],
  [[{ kind: 'file', file: 'b.md' }], false, 'b.md', 'b.md'],
])('names the place %#', (places, namesFile, pl, en) => {
  expect(placeText(places, namesFile)).toEqual({ pl, en });
});
