import { expect, it } from 'vitest';
import { cleanPages, isTimedTranscript } from './material';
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

it('takes the times out of plain text, and leaves other formats alone', () => {
  expect(cleanPages(file('wyklad.txt', 'text', SUBTITLES))).toEqual([
    'Dzień dobry państwu.\n\nZaczynamy od fotosyntezy.\n\nZachodzi ona w chloroplastach.',
  ]);
  expect(cleanPages(file('plan.md', 'markdown', '[12:30] przerwa'))).toEqual(['[12:30] przerwa']);
});

it.each<[string, TopicFile, boolean]>([
  ['subtitles', file('a.txt', 'text', SUBTITLES), true],
  ['times in brackets', file('a.txt', 'text', '[00:01] raz\n[00:04] dwa\n[00:09] trzy'), true],
  ['notes with one time', file('a.txt', 'text', 'Popyt\n12:30 kolokwium\nPodaż'), false],
  ['slides', file('a.pptx', 'pptx', SUBTITLES), false],
])('knows whether %s are a transcript', (_name, input, expected) => {
  expect(isTimedTranscript(input)).toBe(expected);
});
