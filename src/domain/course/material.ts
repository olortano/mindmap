import { withoutTimeMarks } from '../kb-intake/source-document';
import type { TopicFile } from './topic';

/** Transcripts of lectures arrive as plain text, often with the times of subtitles. */
export function cleanPages({ format, pages }: TopicFile): readonly string[] {
  return pages.map(({ text }) => (format === 'text' ? withoutTimeMarks(text) : text));
}

const TIMED_LINE = /^[ \t]*[[(<]?(?:\d{1,3}:)?\d{1,2}:[0-5]\d(?![\d:])/;
const MIN_TIMED_LINES = 3;
const MIN_TIMED_SHARE = 0.1;

/** Speech with times. Its lines end where the subtitle was full, so they say nothing about structure. */
export function isTimedTranscript({ format, pages }: TopicFile): boolean {
  if (format !== 'text') return false;
  const lines = pages.flatMap(({ text }) => text.split('\n')).filter((line) => line.trim() !== '');
  const timed = lines.filter((line) => TIMED_LINE.test(line)).length;
  return timed >= MIN_TIMED_LINES && timed >= lines.length * MIN_TIMED_SHARE;
}
