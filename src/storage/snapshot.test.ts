import { describe, expect, it } from 'vitest';
import { civilDate } from '../domain/calendar/civil-date';
import type { ExerciseAttempt } from '../domain/exercises/attempt';
import type { OrganizerEntry, StudyCheck } from '../domain/organizer/entry';
import type { CardProgress } from '../domain/progress/card-progress';
import { previewImport, type Snapshot, serializeSnapshot } from '../domain/snapshot/snapshot';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { sampleSubject } from '../testing/sample-subject';
import type { LocalDatabase } from './database';
import { importSnapshot, readSnapshot } from './snapshot';

const NOW = 1_767_225_600_000;

const progress = (name: string, reviewedAt: number, mastery = 0.5): CardProgress => ({
  subjectId: 'physics',
  cardId: `topic:${name}`,
  mastery,
  reviewCount: 2,
  fsrs: { stability: 3.5, difficulty: 5.25, reviewedAt },
});

const attempt = (answeredAt: number, change: Partial<ExerciseAttempt> = {}): ExerciseAttempt => ({
  subjectId: 'physics',
  exerciseId: 'average-speed',
  answeredAt,
  variant: 1,
  answer: 2.5,
  unit: '',
  outcome: 'correct',
  hintsUsed: 0,
  cardId: null,
  ...change,
});

const day = (dayOfMonth: number) => {
  const date = civilDate(2026, 12, dayOfMonth);
  if (date === null) throw new Error('expected a real day');
  return date;
};

const entry = (id: string, updatedAt: number, weight = 50): OrganizerEntry => ({
  id,
  subjectId: null,
  kind: 'credit',
  note: 'WF',
  date: day(25),
  time: null,
  weight,
  isCompleted: false,
  updatedAt,
});

const check = (taskId: string): StudyCheck => ({ day: day(20), taskId });

const snapshot = (content: Partial<Snapshot>): Snapshot => ({
  schemaVersion: 4,
  exportedAt: '2026-01-01T00:00:00.000Z',
  settings: {},
  subjects: [],
  progress: [],
  attempts: [],
  organizer: { entries: [], checks: [] },
  ...content,
});

const local = snapshot({
  settings: { locale: 'pl' },
  subjects: [{ ...sampleSubject('physics'), title: { pl: 'Moja fizyka', en: 'My physics' } }],
  progress: [progress('older', 200), progress('same', 200), progress('newer', 200)],
  attempts: [attempt(50)],
  organizer: {
    entries: [entry('newer', 200), entry('older', 200), entry('same', 200)],
    checks: [check('topic:physics/motion')],
  },
});

const flashcard = { ...progress('', 150), cardId: 'exercise:average-speed' };
const wrongAttempt = attempt(60, { outcome: 'wrong-value', cardId: flashcard.cardId });

const file = snapshot({
  settings: { locale: 'en', theme: 'dark' },
  subjects: [sampleSubject('physics'), sampleSubject('chemistry')],
  progress: [
    progress('older', 199, 0.9),
    progress('same', 200, 0.9),
    progress('newer', 201, 0.9),
    progress('added', 1, 0.9),
    flashcard,
  ],
  attempts: [attempt(50, { answer: 99 }), wrongAttempt],
  organizer: {
    entries: [
      entry('older', 199, 90),
      entry('same', 200, 90),
      { ...entry('newer', 201, 90), isCompleted: true },
      entry('added', 1, 90),
    ],
    checks: [check('topic:physics/motion'), check('topic:physics/energy')],
  },
});

async function databaseWith(content: Snapshot): Promise<LocalDatabase> {
  const database = inMemoryDatabase();
  await importSnapshot(database, content);
  return database;
}

describe('importSnapshot', () => {
  it('adds what is missing, takes later reviews and keeps everything else', async () => {
    const database = await databaseWith(local);
    await importSnapshot(database, file);
    expect(await readSnapshot(database, NOW)).toEqual(
      snapshot({
        settings: { locale: 'pl', theme: 'dark' },
        subjects: [sampleSubject('chemistry'), ...local.subjects],
        progress: [
          flashcard,
          progress('added', 1, 0.9),
          progress('newer', 201, 0.9),
          progress('older', 200),
          progress('same', 200),
        ],
        attempts: [attempt(50), wrongAttempt],
        organizer: {
          entries: [
            entry('added', 1, 90),
            { ...entry('newer', 201, 90), isCompleted: true },
            entry('older', 200),
            entry('same', 200),
          ],
          checks: [check('topic:physics/energy'), check('topic:physics/motion')],
        },
      }),
    );
  });

  it('takes the longer history when the clock was set back', async () => {
    const database = await databaseWith(snapshot({ progress: [progress('a', 200)] }));
    const longer = { ...progress('a', 200, 0.9), reviewCount: 5 };
    await importSnapshot(database, snapshot({ progress: [longer] }));
    await importSnapshot(database, snapshot({ progress: [progress('a', 200)] }));
    expect((await readSnapshot(database, NOW)).progress).toEqual([longer]);
  });

  it('changes nothing the second time', async () => {
    const database = await databaseWith(local);
    await importSnapshot(database, file);
    const once = await readSnapshot(database, NOW);
    await importSnapshot(database, file);
    expect(await readSnapshot(database, NOW)).toEqual(once);
  });

  it('finishes after an interruption at any statement', async () => {
    const complete = await databaseWith(local);
    await importSnapshot(complete, file);
    const expected = await readSnapshot(complete, NOW);
    const statements =
      file.subjects.length +
      file.progress.length +
      file.attempts.length +
      file.organizer.entries.length +
      file.organizer.checks.length +
      Object.keys(file.settings).length;
    for (let allowed = 0; allowed < statements; allowed += 1) {
      const database = await databaseWith(local);
      let left = allowed;
      const failing: LocalDatabase = {
        ...database,
        execute: async (query, values) => {
          if (left === 0) throw new Error('interrupted');
          left -= 1;
          return database.execute(query, values);
        },
      };
      await expect(importSnapshot(failing, file)).rejects.toThrow('interrupted');
      await importSnapshot(database, file);
      expect(await readSnapshot(database, NOW)).toEqual(expected);
    }
  });

  it('changes exactly as many records as previewImport announces', async () => {
    const database = await databaseWith(local);
    const before = await readSnapshot(database, NOW);
    const preview = previewImport(before, file);
    await importSnapshot(database, file);
    const after = await readSnapshot(database, NOW);

    const old = new Map(before.progress.map((item) => [item.cardId, JSON.stringify(item)]));
    const changed = after.progress.filter(
      (item) => old.has(item.cardId) && old.get(item.cardId) !== JSON.stringify(item),
    );
    expect(preview).toEqual({
      subjects: { added: after.subjects.length - before.subjects.length, kept: 1 },
      progress: {
        added: after.progress.length - before.progress.length,
        updated: changed.length,
        kept: 2,
      },
      attempts: { added: after.attempts.length - before.attempts.length, kept: 1 },
      entries: { added: 1, updated: 1, kept: 2 },
      checks: { added: 1, kept: 1 },
      settings: {
        added: Object.keys(after.settings).length - Object.keys(before.settings).length,
        kept: 1,
      },
    });
    expect(preview.progress).toEqual({ added: 2, updated: 1, kept: 2 });
    expect(preview.attempts).toEqual({ added: 1, kept: 1 });
    expect(after.organizer.entries.map(({ id, weight }) => [id, weight])).toEqual([
      ['added', 90],
      ['newer', 90],
      ['older', 50],
      ['same', 50],
    ]);
    expect(after.organizer.checks).toHaveLength(2);
    expect(previewImport(after, file)).toMatchObject({
      progress: { added: 0, updated: 0, kept: 5 },
      attempts: { added: 0, kept: 2 },
      entries: { added: 0, updated: 0, kept: 4 },
      checks: { added: 0, kept: 2 },
    });
  });
});

describe('readSnapshot', () => {
  it('gives the same file whatever order the records were saved in', async () => {
    const reversed = snapshot({
      settings: Object.fromEntries(Object.entries(file.settings).reverse()),
      subjects: [...file.subjects].reverse(),
      progress: [...file.progress].reverse(),
      attempts: [...file.attempts].reverse(),
      organizer: {
        entries: [...file.organizer.entries].reverse(),
        checks: [...file.organizer.checks].reverse(),
      },
    });
    const exportOf = async (content: Snapshot) =>
      serializeSnapshot(await readSnapshot(await databaseWith(content), NOW));
    expect(await exportOf(reversed)).toBe(await exportOf(file));
  });
});
