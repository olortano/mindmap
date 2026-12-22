import { describe, expect, it } from 'vitest';
import type { AiFailureCode } from '../ai/ask-model';
import { SCHEMA_CODES } from '../domain/kb-contrib/finding';
import { addTopic } from '../domain/kb-intake/edit-intake';
import type { IntakeProblem } from '../domain/kb-intake/review-intake';
import { reviewIntake } from '../domain/kb-intake/review-intake';
import {
  pastedTranscript,
  readExtractionFailure,
  type SourceFailure,
} from '../domain/kb-intake/source-document';
import { SUBMIT_STEPS } from '../github/submit-contribution';
import { LOCALES } from '../i18n/translate';
import { draftOf } from '../testing/sample-intake-draft';
import { appealReply, elasticityReply } from '../testing/sample-study-set';
import type { DeliveryFailure } from './intake-delivery';
import { topicsInOutline } from './intake-places';
import type { DistillFailure, StopReason } from './intake-run';
import {
  deliveryFailureText,
  deliveryText,
  distillFailureText,
  documentText,
  fieldText,
  gateName,
  gateText,
  nameText,
  placeText,
  problemText,
  receiverText,
  sourceFailureText,
  stopText,
} from './intake-text';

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
    // The student asked for notes and not a question.
    expect(texts.join(' ')).not.toMatch(/pyta|\bask\b|question/i);
  });
});

const problem = (part: Partial<IntakeProblem>): IntakeProblem => ({
  gate: 1,
  code: 'blank',
  detail: null,
  place: null,
  ...part,
});

it('names the place of a problem the way the editor labels it', () => {
  const { content } = draftOf(elasticityReply);
  const itemId = content.subject.exercises[0]?.id ?? '';
  const place = (field: string) => placeText({ tab: 'exercises', itemId, field }, content, 'pl');
  expect(place('title.pl')).toBe('Zadanie 1, Tytuł (PL)');
  expect(place('parameters[1].min')).toBe('Zadanie 1, Liczba 2, Od');
  expect(place('parameters[1]')).toBe('Zadanie 1, Liczba 2');
  expect(placeText({ tab: 'subject', itemId: null, field: 'title.en' }, content, 'en')).toBe(
    'The whole set, Title (EN)',
  );
  expect(fieldText('something.new', 'en')).toBe('The whole entry');
});

it('counts topics from top to bottom of the map, and not in the order they were added', () => {
  const { content } = draftOf(appealReply);
  const added = addTopic(
    addTopic(content, null, () => 'last'),
    'appeal',
    () => 'inside',
  );
  const numberOf = (itemId: string) =>
    placeText({ tab: 'map', itemId, field: 'title.pl' }, added, 'pl');
  const ids = topicsInOutline(added.subject).map(({ id }) => id);
  expect(ids).toEqual(['appeal', 'appeal-deadline', 'inside', 'last']);
  expect(ids).not.toEqual(added.subject.topics.map(({ id }) => id));
  expect(ids.map(numberOf)).toEqual([1, 2, 3, 4].map((number) => `Temat ${number}, Tytuł (PL)`));
});

it('does not promise that a text pasted by the student was compared with the material', () => {
  const [first] = reviewIntake(draftOf(elasticityReply)).gates;
  if (first === undefined) throw new Error('expected a gate');
  expect(gateText(first, true, 'pl')).toMatch(/model przepisał.*wklejasz, nie porównujemy/);
  expect(gateText(first, true, 'en')).toMatch(/model copied.*you paste in is not compared/);
});

it('quotes only the start of a long copied passage beside the gates', () => {
  const copied = problem({ code: 'copied', detail: 'a b c d e f g h i j' });
  expect(problemText(copied, 'short', 'pl')).toContain('„a b c d e f g h…”');
  expect(problemText(copied, 'full', 'pl')).toContain('„a b c d e f g h i j”');
});

it('shows the values that break a formula, but no ids', () => {
  const broken = problem({ code: 'division-by-zero', detail: 'a = 0' });
  expect(problemText(broken, 'short', 'en')).toMatch(/: a = 0$/);
  const lost = problem({ code: 'unknown-reference', detail: 'topic-7' });
  expect(problemText(lost, 'short', 'en')).not.toContain('topic-7');
});

it('promises to keep finished parts only when there are any', () => {
  const chunk = { text: 'material', firstPage: 1, lastPage: 1 };
  const done = [{ chunk, content: elasticityReply, copied: [] }];
  const reasons: StopReason[] = [
    { status: 'ai', code: 'cancelled', httpStatus: null, done },
    { status: 'ai', code: 'timeout', httpStatus: null, done },
    { status: 'ai', code: 'missing-key', httpStatus: null, done },
    { status: 'unusable-reply', problems: [], done },
    { status: 'unexpected' },
  ];
  for (const failure of reasons) {
    expect(stopText({ failure, done: [] }, 'pl')).not.toMatch(/części/);
    expect(stopText({ failure, done }, 'pl')).toMatch(/\. Gotowe części są zachowane\.$/);
    expect(stopText({ failure, done }, 'en')).toMatch(/\. The finished parts are kept\.$/);
  }
});

it('describes a document and who receives its text', () => {
  const pages = [
    { number: 1, text: 'a' },
    { number: 2, text: 'b' },
  ];
  expect(documentText({ name: 'w5.pptx', format: 'pptx', pages }, 'pl')).toBe(
    'w5.pptx · Slajdy: 2',
  );
  expect(documentText({ name: 'w5.pdf', format: 'pdf', pages }, 'en')).toBe('w5.pdf · Pages: 2');
  expect(documentText({ name: 'notes.md', format: 'markdown', pages }, 'en')).toBe('notes.md');
  const custom = { provider: 'custom', model: 'm', baseUrl: 'https://ai.example.org/v1' } as const;
  expect(receiverText(custom, 'pl')).toBe('ai.example.org');
});

it('says that a set without exercises needs no trial of a formula', () => {
  const gate = { gate: 2, status: 'not-required', problems: [] } as const;
  expect(gateName(gate, 'pl')).toBe('Próba wzoru (opcjonalna) — N/A');
  expect(gateName(gate, 'en')).toBe('Formula dry-run (optional) — N/A');
});

it('falls back to the other language for a name that is not translated yet', () => {
  expect(nameText({ pl: 'Popyt', en: ' ' }, 'en')).toBe('Popyt');
  expect(nameText({ pl: '', en: '' }, 'pl')).toBe('Bez nazwy');
});

it('offers a way out that still works when the name on GitHub is taken', () => {
  expect(deliveryFailureText('subject-taken', false, 'en')).toMatch(/Change the English title/);
  expect(deliveryFailureText('subject-taken', true, 'en')).toMatch(/JSON file/);
});

describe.each(LOCALES)('in %s', (locale) => {
  it('every problem of a gate has a message', () => {
    const others: IntakeProblem['code'][] = [
      'copied',
      'duplicate',
      'unknown-reference',
      'own-ancestor',
      'undeclared-placeholder',
      'missing-placeholder',
      'division-by-zero',
      'unused-parameter',
      'email',
      'phone',
      'lecturer',
      'secret',
      'control-character',
      'not-utf8',
      'embedded-file',
    ];
    const texts = [...SCHEMA_CODES, ...others].map((code) =>
      problemText(problem({ code }), 'full', locale),
    );
    // Missing and blank are the same to the student.
    expect(new Set(texts).size).toBe(texts.length - 1);
    expect(texts.every((text) => text.length > 8 && !/\{\{|!/.test(text))).toBe(true);
  });

  it('every way to fail on GitHub and every step has a message', () => {
    const codes: DeliveryFailure[] = [
      'offline',
      'unreachable',
      'timeout',
      'keychain',
      'not-configured',
      'denied',
      'expired',
      'signed-out',
      'rejected-token',
      'rate-limited',
      'rejected-request',
      'github-error',
      'bad-response',
      'fork-not-ready',
      'fork-outdated',
      'unknown-subject',
      'subject-taken',
      'secret-in-content',
      'not-ready',
      'unexpected',
    ];
    const failures = codes.map((code) => deliveryFailureText(code, false, locale));
    const steps = SUBMIT_STEPS.map((at) => deliveryText({ step: 'sending', at }, locale));
    expect(new Set([...failures, ...steps]).size).toBe(codes.length + SUBMIT_STEPS.length);
    expect(deliveryText({ step: 'sent', url: 'https://a', number: 7 }, locale)).toContain('7');
    expect(deliveryText({ step: 'idle' }, locale)).toBe('');
    expect(
      stopText({ failure: { status: 'unexpected' }, done: [] }, locale).length,
    ).toBeGreaterThan(20);
  });

  it('every gate explains itself, or its problems do', () => {
    for (const draft of [null, draftOf(elasticityReply)]) {
      for (const gate of reviewIntake(draft).gates) {
        const text = gateText(gate, draft !== null, locale);
        expect(text === null).toBe(gate.problems.length > 0);
      }
    }
  });
});
