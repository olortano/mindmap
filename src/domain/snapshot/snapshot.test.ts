import { describe, expect, it } from 'vitest';
import { sampleSubject } from '../../testing/sample-subject';
import type { TopicProgress } from '../progress/topic-progress';
import { parseSnapshot, previewImport, type Snapshot, serializeSnapshot } from './snapshot';

const progress = (topicId: string, reviewedAt = 1_767_225_600_000): TopicProgress => ({
  subjectId: 'physics',
  topicId,
  mastery: 0.1 + 0.2,
  reviewCount: 3,
  fsrs: { stability: 2.3065, difficulty: 2.118103970459015, reviewedAt },
});

const sample = (): Snapshot => ({
  schemaVersion: 1,
  exportedAt: '2026-01-31T12:00:00.000Z',
  settings: { locale: 'pl' },
  subjects: [sampleSubject()],
  progress: [progress('motion'), progress('dropped-topic')],
});

/** Applies `edits` (path to new value, undefined deletes) to the JSON of a valid file. */
function problemsAfter(edits: Record<string, unknown>) {
  const data = JSON.parse(serializeSnapshot(sample()));
  for (const [path, value] of Object.entries(edits)) {
    const keys = path.split('.');
    const last = keys.pop() ?? '';
    const parent = keys.reduce((node, key) => node[key], data);
    if (value === undefined) delete parent[last];
    else parent[last] = value;
  }
  return problemsOf(JSON.stringify(data));
}

function problemsOf(json: string) {
  const result = parseSnapshot(json);
  return result.ok ? [] : result.problems.map(({ path, code }) => `${path} ${code}`);
}

describe('serializeSnapshot and parseSnapshot', () => {
  it('round-trips every field, including progress on a topic the file does not have', () => {
    const snapshot = sample();
    expect(parseSnapshot(serializeSnapshot(snapshot))).toEqual({ ok: true, snapshot });
  });

  it('writes readable JSON that ends with a newline', () => {
    expect(serializeSnapshot(sample())).toMatch(/^\{\n {2}"schemaVersion": 1,\n[\s\S]*\n\}\n$/);
  });

  it('accepts an export of an empty database', () => {
    const empty = { ...sample(), settings: {}, subjects: [], progress: [] };
    expect(parseSnapshot(serializeSnapshot(empty))).toEqual({ ok: true, snapshot: empty });
  });

  it('keeps a setting named __proto__ as plain data', () => {
    const json = serializeSnapshot(sample()).replace('"locale"', '"__proto__"');
    const result = parseSnapshot(json);
    if (!result.ok) throw new Error('expected a valid file');
    expect(Object.entries(result.snapshot.settings)).toEqual([['__proto__', 'pl']]);
    expect(Object.getPrototypeOf(result.snapshot.settings)).toBe(Object.prototype);
    expect(serializeSnapshot(result.snapshot)).toBe(json);
  });
});

describe('rejecting a file', () => {
  it.each([
    ['', ' not-json'],
    ['{"schemaVersion": 1', ' not-json'],
    ['[]', ' wrong-type'],
    ['null', ' wrong-type'],
    ['{}', 'schemaVersion missing'],
    ['{"schemaVersion": 2, "cards": []}', 'schemaVersion unsupported-version'],
    ['{"schemaVersion": "1"}', 'schemaVersion unsupported-version'],
    ['{"__proto__": {"schemaVersion": 1}}', 'schemaVersion missing'],
  ])('reports one problem for %j', (json, expected) => {
    expect(problemsOf(json)).toEqual([expected]);
  });

  it.each<[string, unknown, string]>([
    ['exportedAt', undefined, 'exportedAt missing'],
    ['exportedAt', 1_767_225_600_000, 'exportedAt wrong-type'],
    ['exportedAt', '2026-01-31', 'exportedAt bad-format'],
    ['exportedAt', '2026-01-31T12:00:00+01:00', 'exportedAt bad-format'],
    ['exportedAt', '2026-02-29T12:00:00.000Z', 'exportedAt bad-format'],
    ['exportedAt', '2026-04-31T12:00:00.000Z', 'exportedAt bad-format'],
    ['exportedAt', '2026-01-00T12:00:00.000Z', 'exportedAt bad-format'],
    ['exportedAt', '2026-01-31T24:00:00.000Z', 'exportedAt bad-format'],
    ['settings', [], 'settings wrong-type'],
    ['settings.theme', true, 'settings.theme wrong-type'],
    ['settings.font size', 12, 'settings["font size"] wrong-type'],
    ['settings.theme', '\ud800', 'settings.theme bad-format'],
    ['notes', [], 'notes unknown-field'],
    ['progress', {}, 'progress wrong-type'],
    ['progress.0', null, 'progress[0] wrong-type'],
    ['progress.1.subjectId', 'Physics', 'progress[1].subjectId bad-format'],
    ['progress.1.mastery', 1.01, 'progress[1].mastery out-of-range'],
    ['progress.1.mastery', '0.5', 'progress[1].mastery wrong-type'],
    ['progress.1.mastery', null, 'progress[1].mastery wrong-type'],
    ['progress.1.reviewCount', 0, 'progress[1].reviewCount out-of-range'],
    ['progress.1.reviewCount', 1.5, 'progress[1].reviewCount wrong-type'],
    ['progress.1.fsrs', undefined, 'progress[1].fsrs missing'],
    ['progress.1.fsrs.stability', 0, 'progress[1].fsrs.stability out-of-range'],
    ['progress.1.fsrs.stability', 1e300, 'progress[1].fsrs.stability out-of-range'],
    ['progress.1.fsrs.difficulty', 0.9, 'progress[1].fsrs.difficulty out-of-range'],
    ['progress.1.fsrs.difficulty', 10.1, 'progress[1].fsrs.difficulty out-of-range'],
    ['progress.1.fsrs.reviewedAt', 0.5, 'progress[1].fsrs.reviewedAt wrong-type'],
    ['progress.1.fsrs.reviewedAt', -1, 'progress[1].fsrs.reviewedAt out-of-range'],
    ['progress.1.fsrs.reviewedAt', 1e16, 'progress[1].fsrs.reviewedAt out-of-range'],
    ['progress.1.topicId', 'motion', 'progress[1] duplicate'],
    ['subjects.1', sampleSubject(), 'subjects[1].id duplicate'],
    ['subjects.0.schemaVersion', 1, 'subjects[0].schemaVersion unknown-field'],
    ['subjects.0.topics.1', sampleSubject().topics[0], 'subjects[0].topics[1].id duplicate'],
    ['subjects.0.exercises.0.constructor', 1, 'subjects[0].exercises[0].constructor unknown-field'],
  ])('names the path when %s is %j', (path, value, expected) => {
    expect(problemsAfter({ [path]: value })).toEqual([expected]);
  });

  it('accepts 29 February in a leap year', () => {
    expect(problemsAfter({ exportedAt: '2028-02-29T12:00:00.000Z' })).toEqual([]);
  });

  it('reports an unknown __proto__ field and a number too large for JSON', () => {
    const json = serializeSnapshot(sample()).replace(
      '"mastery": 0.30000000000000004',
      '"mastery": 1e999, "__proto__": {}',
    );
    expect(problemsOf(json).sort()).toEqual([
      'progress[0].__proto__ unknown-field',
      'progress[0].mastery out-of-range',
    ]);
  });

  it('collects every problem, including a duplicate of a broken item', () => {
    const problems = problemsAfter({
      'progress.0.mastery': 2,
      'progress.1.topicId': 'motion',
      'progress.1.fsrs.stability': 'high',
      'subjects.0.title.pl': ' ',
      extra: 1,
    });
    expect(problems.sort()).toEqual([
      'extra unknown-field',
      'progress[0].mastery out-of-range',
      'progress[1] duplicate',
      'progress[1].fsrs.stability wrong-type',
      'subjects[0].title.pl bad-format',
    ]);
  });
});

describe('previewImport', () => {
  it('counts what is new, what is later and what stays', () => {
    const current = {
      ...sample(),
      progress: [progress('a', 10), progress('b', 10), progress('c', 10)],
    };
    const incoming = {
      ...sample(),
      settings: { locale: 'en', theme: 'dark', constructor: 'x' },
      subjects: [sampleSubject(), sampleSubject('chemistry')],
      progress: [progress('a', 9), progress('b', 10), progress('c', 11), progress('d', 1)],
    };
    expect(previewImport(current, incoming)).toEqual({
      subjects: { added: 1, kept: 1 },
      progress: { added: 1, updated: 1, kept: 2 },
      settings: { added: 2, kept: 1 },
    });
  });
});
