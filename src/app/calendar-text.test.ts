import { describe, expect, it } from 'vitest';
import {
  MAX_LINES,
  MAX_TEXT_BYTES,
  readTextFailure,
  readTextFile,
  receiverOf,
} from './calendar-text';

const file = (text: string, format = 'text') => ({
  name: 'terminy.txt',
  format,
  pages: [{ number: 1, text }],
});
const refusalOf = (data: unknown) => {
  const result = readTextFile(data);
  return result === null || result.ok ? null : result.refusal;
};

describe('a text file for the calendar', () => {
  it('keeps every word, names and hours too', () => {
    const text = '[10:00] egzamin, dr Jan Kowalski, jan@example.com';
    expect(readTextFile(file(text))).toEqual({ ok: true, name: 'terminy.txt', text });
  });

  it('is nothing when the dialog was closed', () => {
    expect(readTextFile(null)).toBeNull();
  });

  it('is refused when it is empty, of another kind or not what the shell sends', () => {
    expect(refusalOf(file(' \n\t\r\n'))).toBe('empty');
    expect(refusalOf(file('15.06 egzamin', 'pdf'))).toBe('not-text');
    expect(refusalOf(file('15.06 egzamin', 'markdown'))).toBe('not-text');
    expect(refusalOf({ name: 'a.txt' })).toBe('unreadable');
    expect(refusalOf('text')).toBe('unreadable');
  });

  it('has a limit in bytes, where a Polish letter counts twice', () => {
    expect(refusalOf(file('a'.repeat(MAX_TEXT_BYTES)))).toBeNull();
    expect(refusalOf(file('a'.repeat(MAX_TEXT_BYTES + 1)))).toBe('too-large');
    expect(refusalOf(file('ą'.repeat(MAX_TEXT_BYTES / 2 + 1)))).toBe('too-large');
  });

  it('has a limit of lines, where empty ones do not count', () => {
    expect(refusalOf(file('15.06\n\n'.repeat(MAX_LINES)))).toBeNull();
    expect(refusalOf(file('15.06\r\n'.repeat(MAX_LINES + 1)))).toBe('too-many-lines');
  });

  it('explains what the shell refuses', () => {
    expect(readTextFailure({ code: 'no-text', limit: null })).toBe('empty');
    expect(readTextFailure({ code: 'too-large', limit: 5 })).toBe('too-large');
    expect(readTextFailure({ code: 'unsupported-format', limit: null })).toBe('not-text');
    expect(readTextFailure(new Error('gone'))).toBe('unreadable');
    expect(readTextFailure(undefined)).toBe('unreadable');
  });
});

describe('a dropped file', () => {
  const text = { ok: true, data: file('15.06 egzamin') } as const;
  const pdf = { ok: true, data: file('wykład', 'pdf') } as const;
  const failure = (code: string) => ({ ok: false, error: { code, limit: null } }) as const;

  it('goes to the calendar when that is open and the file can be a plan', () => {
    for (const drop of [text, failure('no-text'), failure('too-large')]) {
      expect(receiverOf(drop, 'calendar')).toBe('calendar');
    }
  });

  it('goes to the studio when it is a picture or a lecture', () => {
    for (const drop of [pdf, failure('unsupported-format'), failure('scanned')]) {
      expect(receiverOf(drop, 'calendar')).toBe('studio');
    }
  });

  it('goes to the open topic whatever it is', () => {
    for (const drop of [text, pdf, failure('no-text'), failure('unsupported-format')]) {
      expect(receiverOf(drop, 'topics')).toBe('topics');
    }
  });

  it('goes to the studio from every other screen', () => {
    for (const screen of ['assessments', 'map', 'intake', 'professor']) {
      expect(receiverOf(text, screen)).toBe('studio');
      expect(receiverOf(failure('no-text'), screen)).toBe('studio');
    }
  });
});
