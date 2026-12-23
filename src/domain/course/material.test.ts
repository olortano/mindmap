import { describe, expect, it } from 'vitest';
import { chunkDocument } from '../kb-intake/chunks';
import { isTimedTranscript, materialOf } from './material';
import type { TopicFile } from './topic';

const file = (
  name: string,
  format: TopicFile['format'],
  ...texts: readonly string[]
): TopicFile => ({
  name,
  format,
  pages: texts.map((text, index) => ({ number: index + 1, text })),
  addedAt: 1,
});

const SUBTITLES = `1
00:00:01,000 --> 00:00:05,000
Dzień dobry państwu.

2
00:00:05,000 --> 00:00:09,000
Zaczynamy od fotosyntezy.

3
00:00:09,000 --> 00:00:12,000
Zachodzi ona w chloroplastach.`;

describe('the material of a topic', () => {
  it('joins the files and numbers their pages from 1 again', () => {
    const material = materialOf([
      file('slajdy.pptx', 'pptx', 'Popyt', 'Podaż'),
      file('notatki.md', 'markdown', '# Równowaga'),
    ]);
    expect(material).toEqual({
      name: 'slajdy.pptx, notatki.md',
      format: 'text',
      pages: [
        { number: 1, text: 'Popyt' },
        { number: 2, text: 'Podaż' },
        { number: 3, text: '# Równowaga' },
      ],
    });
    expect(chunkDocument(material, 1000)).toEqual([
      { text: 'Popyt\n\nPodaż\n\n# Równowaga', firstPage: 1, lastPage: 3 },
    ]);
  });

  it('keeps the format when all files share it', () => {
    const files = [file('a.pdf', 'pdf', 'Popyt'), file('b.pdf', 'pdf', 'Podaż')];
    expect(materialOf(files).format).toBe('pdf');
  });

  it('takes the times out of plain text, and leaves other formats alone', () => {
    const { pages } = materialOf([
      file('wyklad.txt', 'text', SUBTITLES),
      file('plan.md', 'markdown', '[12:30] przerwa'),
    ]);
    expect(pages.map(({ text }) => text)).toEqual([
      'Dzień dobry państwu.\n\nZaczynamy od fotosyntezy.\n\nZachodzi ona w chloroplastach.',
      '[12:30] przerwa',
    ]);
  });
});

it.each<[string, TopicFile, boolean]>([
  ['subtitles', file('a.txt', 'text', SUBTITLES), true],
  ['times in brackets', file('a.txt', 'text', '[00:01] raz\n[00:04] dwa\n[00:09] trzy'), true],
  ['notes with one time', file('a.txt', 'text', 'Popyt\n12:30 kolokwium\nPodaż'), false],
  ['slides', file('a.pptx', 'pptx', SUBTITLES), false],
])('knows whether %s are a transcript', (_name, input, expected) => {
  expect(isTimedTranscript(input)).toBe(expected);
});
