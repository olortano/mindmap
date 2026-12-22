import { beforeEach, describe, expect, it } from 'vitest';
import { flashcardCardId, reviewQueue } from '../domain/cards/cards';
import { decode } from '../domain/decoding/decoder';
import { studySet } from '../domain/kb-intake/decode-study-set';
import type { StudySet } from '../domain/kb-intake/study-set';
import { progressOf, recordReview } from '../domain/progress/card-progress';
import { fixedClock } from '../testing/fixed-clock';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { sampleStudySet } from '../testing/sample-study-set';
import type { LocalDatabase } from './database';
import { readProgress, saveProgress } from './progress';
import { deleteStudySet, importStudySet, readStudySets, saveStudySet } from './study-sets';

const NOW = 1_767_225_600_000;
const LAST_TIME = 253_402_300_799_999;
const API_KEY = `sk-proj-${'Ab1'.repeat(12)}`;
const TABLES = ['kb_subjects', 'kb_topics', 'kb_terms', 'kb_exercises', 'kb_flashcards'] as const;

let database: LocalDatabase;
beforeEach(() => {
  database = inMemoryDatabase();
});

const rowsOf = (table: string) =>
  database.select<Record<string, unknown>[]>(`SELECT * FROM ${table}`);
const counts = async () => {
  const rows = await Promise.all(TABLES.map(rowsOf));
  return rows.map(({ length }) => length);
};
const failureOf = async (action: Promise<unknown>) =>
  String(await action.then(() => 'no error').catch((error: unknown) => error));

const withFirstCard = (change: object, set = sampleStudySet()): StudySet => ({
  ...set,
  flashcards: set.flashcards.map((card, index) => (index === 0 ? { ...card, ...change } : card)),
});

describe('study sets', () => {
  it('start empty', async () => {
    expect(await readStudySets(database)).toEqual([]);
  });

  it('read back every field in the order of the material, by subject', async () => {
    const sets = [sampleStudySet('optics', 0), sampleStudySet('physics', LAST_TIME)];
    for (const set of sets.toReversed()) await saveStudySet(database, set);
    expect(await readStudySets(database)).toEqual(sets);
    expect(await counts()).toEqual([2, 2, 2, 2, 4]);
  });

  it('keep flashcards in columns of their own', async () => {
    const set = sampleStudySet();
    await saveStudySet(database, set);
    const [first] = set.flashcards;
    expect((await rowsOf('kb_flashcards'))[0]).toEqual({
      subject_id: 'physics',
      id: 'c1',
      topic_id: 'motion',
      position: 0,
      question_pl: first?.question.pl,
      question_en: first?.question.en,
      answer_pl: first?.answer.pl,
      answer_en: first?.answer.en,
      source_ref: JSON.stringify(first?.sourceRef),
    });
  });

  it('are replaced as a whole when applied again', async () => {
    await saveStudySet(database, sampleStudySet());
    await saveStudySet(database, sampleStudySet('optics'));
    const { subject, flashcards } = sampleStudySet();
    const again: StudySet = {
      subject: {
        ...subject,
        topics: [
          ...subject.topics.map((topic) => ({ ...topic, glossaryIds: [] })),
          ...subject.topics.map((topic) => ({ ...topic, id: 'rest', glossaryIds: [] })),
        ],
        glossary: [],
        exercises: [],
      },
      flashcards: flashcards.slice(1),
      appliedAt: NOW - 1,
    };
    await saveStudySet(database, again);
    expect(await readStudySets(database)).toEqual([sampleStudySet('optics'), again]);
  });

  it('are deleted with all their parts, and only they', async () => {
    await saveStudySet(database, sampleStudySet());
    await saveStudySet(database, sampleStudySet('optics'));
    await deleteStudySet(database, 'physics');
    expect(await readStudySets(database)).toEqual([sampleStudySet('optics')]);
    expect(await counts()).toEqual([1, 1, 1, 1, 2]);
  });

  it('are imported when they are new or were applied later', async () => {
    const local = sampleStudySet();
    await saveStudySet(database, local);
    const other = (appliedAt: number) => ({ ...local, flashcards: [], appliedAt });
    await importStudySet(database, other(NOW));
    expect(await readStudySets(database)).toEqual([local]);
    await importStudySet(database, other(NOW + 1));
    expect(await readStudySets(database)).toEqual([other(NOW + 1)]);
  });
});

describe('a set with mistakes', () => {
  it.each<[string, StudySet, string]>([
    ['a lecturer', withFirstCard({ answer: { pl: 'dr Jan Testowy', en: 'a' } }), 'gate 3 lecturer'],
    [
      'a banned source note',
      withFirstCard({ sourceRef: { type: 'own-words', note: 'slajd 3' } }),
      'gate 1 bad-source',
    ],
    ['an unknown topic', withFirstCard({ topicId: 'x' }), 'gate 1 unknown-reference'],
    ['the bytes of a file', withFirstCard({ bytes: '%PDF-1.7' }), 'gate 1 unknown-field'],
  ])('such as %s is not saved, and the error does not quote it', async (_name, set, codes) => {
    await saveStudySet(database, sampleStudySet());
    expect(await failureOf(saveStudySet(database, set))).toBe(
      `RangeError: A study set with mistakes cannot be saved: ${codes}`,
    );
    expect(await readStudySets(database)).toEqual([sampleStudySet()]);
  });

  it('is saved without a pasted API key', async () => {
    await saveStudySet(database, withFirstCard({ answer: { pl: `a\n${API_KEY}`, en: 'a' } }));
    expect((await readStudySets(database))[0]?.flashcards[0]?.answer.pl).toBe('a\n[REDACTED]');
    expect(JSON.stringify(await Promise.all(TABLES.map(rowsOf)))).not.toContain(API_KEY);
  });
});

describe('SQLite', () => {
  type Json = Record<string, unknown>;
  const raw = (): { subject: Json; flashcards: Json[]; appliedAt: unknown } =>
    structuredClone(sampleStudySet()) as never;
  const apply = ({ subject, flashcards, appliedAt }: ReturnType<typeof raw>) =>
    database.execute('INSERT INTO applied_study_sets VALUES (?, ?, ?)', [
      JSON.stringify(subject),
      JSON.stringify(flashcards),
      appliedAt,
    ]);

  it.each<[string, (set: ReturnType<typeof raw>) => unknown]>([
    ['a subject without an id', ({ subject }) => delete subject.id],
    ['a time after the year 9999', (set) => Object.assign(set, { appliedAt: LAST_TIME + 1 })],
    ['a negative time', (set) => Object.assign(set, { appliedAt: -1 })],
    [
      'a topic twice',
      ({ subject }) => Object.assign(subject, { topics: [subject.topics, subject.topics].flat() }),
    ],
    ['a topic without an id', ({ subject }) => Object.assign(subject, { topics: [{}] })],
    ['a topic that is a text', ({ subject }) => Object.assign(subject, { topics: ['motion'] })],
    ['a term without an id', ({ subject }) => Object.assign(subject, { glossary: [{}] })],
    [
      'an exercise about nothing',
      ({ subject }) => Object.assign(subject, { exercises: [{ id: 'a', topicId: 'x' }] }),
    ],
    [
      'an exercise without a topic',
      ({ subject }) => Object.assign(subject, { exercises: [{ id: 'a' }] }),
    ],
    [
      'a flashcard about nothing',
      ({ flashcards }) => Object.assign(flashcards[1] ?? {}, { topicId: 'x' }),
    ],
    ['a flashcard twice', ({ flashcards }) => Object.assign(flashcards[1] ?? {}, { id: 'c1' })],
    [
      'a blank question',
      ({ flashcards }) => Object.assign(flashcards[1] ?? {}, { question: { pl: 'a', en: ' ' } }),
    ],
    ['no answer', ({ flashcards }) => delete flashcards[1]?.answer],
    ['a flashcard without a source', ({ flashcards }) => delete flashcards[1]?.sourceRef],
  ])('refuses %s and keeps the set that was there', async (_name, damage) => {
    const before = { ...sampleStudySet(), appliedAt: NOW - 1 };
    await saveStudySet(database, before);
    const set = raw();
    await apply(set);
    await deleteStudySet(database, 'physics');
    await saveStudySet(database, before);
    damage(set);
    await expect(apply(set)).rejects.toThrow(/constraint failed|malformed JSON|cannot store/);
    expect(await readStudySets(database)).toEqual([before]);
  });

  it.each([
    ["UPDATE kb_topics SET id = 'other'"],
    ["UPDATE kb_topics SET content = '[]'"],
    ["UPDATE kb_topics SET content = '{'"],
    ["UPDATE kb_terms SET id = 'other'"],
    ["UPDATE kb_exercises SET content = json_set(content, '$.topicId', 'other')"],
    ["UPDATE kb_exercises SET content = json_remove(content, '$.topicId')"],
    ["UPDATE kb_subjects SET content = json_remove(content, '$.id')"],
    ["UPDATE kb_flashcards SET topic_id = 'other'"],
    ["UPDATE kb_flashcards SET answer_en = ''"],
    ['UPDATE kb_flashcards SET source_ref = \'"note"\''],
    ['UPDATE kb_flashcards SET position = -1'],
    ['UPDATE kb_flashcards SET position = 0'],
    ['UPDATE kb_subjects SET applied_at = 0.5'],
  ])('refuses %s', async (statement) => {
    await saveStudySet(database, sampleStudySet());
    await expect(database.execute(statement)).rejects.toThrow(
      /constraint failed|malformed JSON|cannot store/,
    );
  });

  it('accepts everything that the decoder of an import accepts', async () => {
    const texts = [
      '\u0000',
      '\u0000a',
      'a\u0000b',
      '\u200B',
      "'; DROP TABLE kb_topics; --",
      '\\u0000',
      '"',
    ];
    for (const text of texts) {
      const both = { pl: text, en: text };
      const set = withFirstCard({
        question: both,
        answer: both,
        sourceRef: { type: 'own-words', note: text },
      });
      const accepted = decode(studySet, set);
      if (!accepted.ok) continue;
      const fresh = inMemoryDatabase();
      await importStudySet(fresh, accepted.value);
      expect(await readStudySets(fresh)).toEqual([accepted.value]);
    }
  });
});

describe('a damaged file', () => {
  it.each([
    [`UPDATE kb_subjects SET content = '${API_KEY}'`, 'subject.id: missing'],
    [
      `UPDATE kb_topics SET content = json_set(content, '$."${API_KEY}"', 1)`,
      'content: unknown-field',
    ],
    [
      `UPDATE kb_flashcards SET source_ref = '{"note": "${API_KEY}"}'`,
      'flashcards[0].sourceRef.type: missing',
    ],
    [`UPDATE kb_flashcards SET id = '${API_KEY}' WHERE id = 'c1'`, 'flashcards[0].id: bad-format'],
  ])('is reported without its content instead of read: %s', async (damage, named) => {
    await saveStudySet(database, sampleStudySet());
    await database.execute('PRAGMA ignore_check_constraints = ON');
    await database.execute(damage);
    const failure = await failureOf(readStudySets(database));
    expect(failure).toMatch(/^RangeError: SQLite holds a broken study set/);
    expect(failure).toContain(named);
    expect(failure).not.toContain(API_KEY);
  });
});

describe('a review of a flashcard', () => {
  it('schedules it with FSRS and survives when the set is applied again', async () => {
    const clock = fixedClock('2026-12-22T08:00:00Z');
    const set = sampleStudySet('physics', clock.now());
    await saveStudySet(database, set);
    const cards = set.flashcards.map((card) => ({ ...card, id: flashcardCardId(card.id) }));
    const queue = async () => {
      const progress = progressOf(await readProgress(database), 'physics');
      return reviewQueue(cards, progress, clock.now()).map(({ id }) => id);
    };
    expect(await queue()).toEqual(['flashcard:c1', 'flashcard:a2']);

    const card = { subjectId: 'physics', cardId: 'flashcard:c1' };
    const reviewed = recordReview(card, null, 'good', clock.now());
    await saveProgress(database, reviewed);
    expect(await queue()).toEqual(['flashcard:a2']);

    await saveStudySet(database, { ...set, flashcards: set.flashcards.slice(1) });
    await saveStudySet(database, set);
    await deleteStudySet(database, 'physics');
    await saveStudySet(database, set);
    expect(await readProgress(database)).toEqual([reviewed]);

    clock.advanceDays(30);
    expect(await queue()).toEqual(['flashcard:c1', 'flashcard:a2']);
  });
});
