import { describe, expect, it } from 'vitest';
import fixture from '../../testing/extracted-documents.json';
import {
  MAX_CHARACTERS,
  pastedTranscript,
  readExtraction,
  readExtractionFailure,
  type SourceResult,
} from './source-document';

function textsOf(result: SourceResult | null): readonly string[] {
  if (!result?.ok) throw new Error(JSON.stringify(result));
  return result.document.pages.map(({ text }) => text);
}
const transcript = (text: string) => textsOf(pastedTranscript(text)).join('|');
const page = (text: string, number = 1) => ({ number, text });
const file = (...texts: readonly string[]) => ({
  name: 'a.pdf',
  format: 'pdf',
  pages: texts.map((text, index) => page(text, index + 1)),
});

describe('a file', () => {
  it.each([
    ['pptx', fixture.pptx],
    ['markdown', fixture.markdown],
    ['text', fixture.text],
  ])('of the format %s is read as it is', (_format, extracted) => {
    expect(readExtraction(extracted)).toEqual({ ok: true, document: extracted });
  });

  it('of the format pdf loses its lecturer and keeps its empty page and its formula', () => {
    const [first, ...others] = fixture.pdf.pages;
    expect(readExtraction(fixture.pdf)).toEqual({
      ok: true,
      document: {
        ...fixture.pdf,
        pages: [{ number: 1, text: 'Elastyczność cenowa popytu\n, ' }, ...others],
      },
    });
    expect(first?.text).toContain('Kowalski');
  });

  it('is nothing when the student closed the dialog', () => {
    expect(readExtraction(null)).toBeNull();
  });

  it.each<[string, unknown]>([
    ['no value', undefined],
    ['a text', 'text'],
    ['no pages', { ...file(), pages: [] }],
    ['a page 0', { ...file(), pages: [page('a', 0)] }],
    ['a page twice', { ...file(), pages: [page('a'), page('b')] }],
    ['an unknown format', { ...file('a'), format: 'docx' }],
    ['the bytes of the file', { ...file('a'), bytes: [37, 80, 68, 70] }],
  ])('with %s is unreadable', (_name, data) => {
    expect(readExtraction(data)).toEqual({
      ok: false,
      failure: { code: 'unreadable', limit: null },
    });
  });

  it('can have as many characters as the limit, on all pages together', () => {
    const half = 'żaba '.repeat(MAX_CHARACTERS / 10);
    expect(readExtraction(file(half, half))?.ok).toBe(true);
    expect(readExtraction(file(half, `${half}.`))).toEqual({
      ok: false,
      failure: { code: 'too-much-text', limit: 400_000 },
    });
  });

  it('with nothing but personal data has no text', () => {
    expect(readExtraction(file('jan@example.com', ' \n'))).toEqual({
      ok: false,
      failure: { code: 'no-text', limit: null },
    });
  });

  it.each([
    ['![a](data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==) po', '![a]() po'],
    ['przed DATA:application/pdf;name=a.pdf;base64,JVBERi0xLjcK po', 'przed  po'],
    [
      `a data:image/png;base64,\n${'QUJD'.repeat(19)}\n${'QUJD'.repeat(19)}\nQUI=\nNastępne zdanie`,
      'a \nNastępne zdanie',
    ],
    ['Pole data: 12 maja', 'Pole data: 12 maja'],
  ])('loses a file embedded in its text: %#', (text, expected) => {
    expect(textsOf(readExtraction(file(text)))).toEqual([expected]);
  });
});

describe('a refusal of the extractor', () => {
  it.each([
    ['unsupported-format', null],
    ['too-large', 50],
    ['too-many-pages', 500],
    ['encrypted', null],
    ['scanned', null],
    ['no-text', null],
    ['damaged', null],
    ['too-slow', 30],
    ['unreadable', null],
  ])('keeps the code %s and the limit %s', (code, limit) => {
    expect(readExtractionFailure({ code, limit })).toEqual({ code, limit });
  });

  it.each([
    [undefined],
    ['failed to open /Users/jan/wyklad.pdf'],
    [{ code: 'other', limit: null }],
    [{ code: 'too-large', limit: null }],
    [{ code: 'scanned', limit: null, path: '/Users/jan' }],
  ])('in another shape, %j, becomes unreadable without its text', (error) => {
    expect(readExtractionFailure(error)).toEqual({ code: 'unreadable', limit: null });
  });
});

describe('a pasted transcript', () => {
  it('is one page', () => {
    expect(pastedTranscript(' Dzień dobry.\r\nZaczynamy. ')).toEqual({
      ok: true,
      document: {
        name: 'transcript',
        format: 'transcript',
        pages: [page('Dzień dobry.\nZaczynamy.')],
      },
    });
  });

  it.each([
    ['[00:12:34] Popyt spada. [1:05] Cena rośnie.', 'Popyt spada.  Cena rośnie.'],
    ['00:12:34 Popyt spada.\n(00:12:40) Cena rośnie.', 'Popyt spada.\nCena rośnie.'],
    ['0:12\nPopyt spada.\n0:17\nCena rośnie.', 'Popyt spada.\n\nCena rośnie.'],
    [
      '1\n00:00:01,000 --> 00:00:04,000\nPopyt spada.\n\n2\n00:00:05,000 --> 00:00:06,500\nCena rośnie.',
      'Popyt spada.\n\nCena rośnie.',
    ],
    [
      'WEBVTT - wykład\n\n00:01.000 --> 00:04.000 align:start\nPopyt <00:02.000>spada.',
      'Popyt spada.',
    ],
  ])('loses its time marks: %j', (pasted, expected) => {
    expect(transcript(pasted)).toBe(expected);
  });

  it.each(['12:30 przerwa', 'Zajęcia o 12:30.', 'Skala 1:200 i proporcja 3:20', '2\nDwa.'])(
    'keeps %j',
    (text) => {
      expect(transcript(text)).toBe(text);
    },
  );

  it('loses its lecturer too', () => {
    expect(transcript('Mówi dr Anna Nowak.\nPytanie do Anny Nowak o popyt.')).toBe(
      'Mówi .\nPytanie do  o popyt.',
    );
  });

  it.each(['', ' \n\t ', '[00:01:02]\n00:01:03'])('without words, %j, has no text', (text) => {
    expect(pastedTranscript(text)).toEqual({
      ok: false,
      failure: { code: 'no-text', limit: null },
    });
  });

  it('has the same limit as a file', () => {
    expect(pastedTranscript('a'.repeat(MAX_CHARACTERS + 1))).toEqual({
      ok: false,
      failure: { code: 'too-much-text', limit: MAX_CHARACTERS },
    });
  });
});
