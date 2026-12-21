import { describe, expect, it } from 'vitest';
import type { AiFailureCode } from '../ai/ask-model';
import {
  pastedTranscript,
  readExtractionFailure,
  type SourceFailure,
} from '../domain/kb-intake/source-document';
import { LOCALES } from '../i18n/translate';
import { type DistillFailure, distillFailureText, sourceFailureText } from './intake-text';

it('tells what to do with a scanned file', () => {
  const failure = readExtractionFailure({ code: 'scanned', limit: null });
  expect(sourceFailureText(failure, 'pl')).toBe(
    'Ten PDF zawiera tylko obrazy stron, bez tekstu. Rozpoznaj w nim tekst programem z OCR i wybierz nowy plik albo wklej tekst.',
  );
  expect(sourceFailureText(failure, 'en')).toMatch(/only pictures of pages.*OCR.*paste the text/);
});

describe.each(LOCALES)('in %s', (locale) => {
  it('every refusal of a file or a transcript has its own message with its limit', () => {
    const failures: SourceFailure[] = [
      { code: 'unsupported-format', limit: null },
      { code: 'too-large', limit: 51 },
      { code: 'too-many-pages', limit: 502 },
      { code: 'encrypted', limit: null },
      { code: 'scanned', limit: null },
      { code: 'no-text', limit: null },
      { code: 'damaged', limit: null },
      { code: 'too-slow', limit: 33 },
      { code: 'unreadable', limit: null },
    ];
    const tooLong = pastedTranscript('a'.repeat(400_001));
    if (tooLong.ok) throw new Error('expected a refusal');
    const texts = [...failures, tooLong.failure].map((failure) =>
      sourceFailureText(failure, locale),
    );
    expect(new Set(texts).size).toBe(10);
    expect(texts.join()).not.toContain('{{');
    for (const limit of [/\b51 MB/, /\b502\b/, /\b33 s\b/, /\b400[\s,]000\b/]) {
      expect(texts.filter((text) => limit.test(text))).toHaveLength(1);
    }
  });

  it('every way to fail with a model has a message', () => {
    const codes: AiFailureCode[] = [
      'offline',
      'unreachable',
      'timeout',
      'cancelled',
      'missing-key',
      'keychain',
      'rejected-key',
      'unknown-model',
      'rate-limited',
      'no-credit',
      'rejected-request',
      'provider-error',
      'refused',
      'bad-response',
    ];
    const set = { subject: {}, flashcards: [] } as never;
    const failures: DistillFailure[] = [
      ...codes.map((code) => ({ status: 'ai', code, httpStatus: null, done: [] }) as const),
      { status: 'unusable-reply', problems: [{ path: '', code: 'not-json' }], done: [] },
      { status: 'unusable-reply', problems: [{ path: '', code: 'cut-off' }], done: [] },
      { status: 'blocked', set, gates: [], findings: [], copied: [], done: [] },
    ];
    const texts = failures.map((failure) => distillFailureText(failure, locale));
    expect(new Set(texts).size).toBe(17);
    expect(texts.every((text) => text.length > 20 && !text.includes('{{'))).toBe(true);
  });
});
