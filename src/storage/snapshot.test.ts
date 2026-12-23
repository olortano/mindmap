import { describe, expect, it } from 'vitest';
import { civilDate } from '../domain/calendar/civil-date';
import type { ExerciseAttempt } from '../domain/exercises/attempt';
import type { KbDraft } from '../domain/kb-contrib/draft';
import type { StudySet } from '../domain/kb-intake/study-set';
import type { OrganizerEntry, StudyCheck } from '../domain/organizer/entry';
import type { CardProgress } from '../domain/progress/card-progress';
import { previewImport, type Snapshot, serializeSnapshot } from '../domain/snapshot/snapshot';
import type { Quiz, TutorMessage, TutorThread } from '../domain/tutor/thread';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { emptyExerciseDraft } from '../testing/sample-kb-drafts';
import { sampleOpenTest } from '../testing/sample-open-tests';
import { sampleStudySet } from '../testing/sample-study-set';
import { sampleSubject } from '../testing/sample-subject';
import { sampleTopic, sampleTopicFile, sampleTopicMap } from '../testing/sample-topics';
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

const message = (sentAt: number, text: string): TutorMessage => ({
  role: 'student',
  request: 'question',
  text,
  sentAt,
});

const quiz = (askedAt: number, chosenIds: readonly (string | null)[]): Quiz => ({
  askedAt,
  questions: chosenIds.map((chosenId) => ({
    termId: 'path',
    optionIds: ['speed', 'path'],
    chosenId,
  })),
});

/** The last digit tells the threads apart, and they are read in this order. */
const thread = (digit: number, change: Partial<TutorThread> = {}): TutorThread => ({
  id: `5e2a9d04-7b3c-4d18-a6f1-83c0b5e7f94${digit}`,
  subjectId: 'physics',
  startedAt: 100,
  topic: null,
  messages: [],
  quizzes: [],
  ...change,
});

const draft = (digit: number, updatedAt: number, subjectId = 'physics'): KbDraft => ({
  ...emptyExerciseDraft(subjectId),
  id: `2f8e6c14-0a5d-4b93-9c7e-d4e1b8a03f5${digit}`,
  updatedAt,
});

/** `cards` tells two versions of one set apart. */
const studySet = (id: string, appliedAt: number, cards: number): StudySet => {
  const set = sampleStudySet(id, appliedAt);
  return { ...set, flashcards: set.flashcards.slice(0, cards) };
};

const snapshot = (content: Partial<Snapshot>): Snapshot => ({
  schemaVersion: 9,
  exportedAt: '2026-01-01T00:00:00.000Z',
  settings: {},
  subjects: [],
  progress: [],
  attempts: [],
  organizer: { entries: [], checks: [] },
  tutor: { provider: null, threads: [] },
  kbDrafts: [],
  studySets: [],
  topics: [],
  openTests: [],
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
  tutor: {
    provider: { provider: 'openai', model: 'local', baseUrl: null },
    threads: [
      thread(1, {
        topic: { topicId: 'motion', pinnedAt: 200 },
        messages: [message(100, 'local'), message(300, 'only here')],
        quizzes: [quiz(400, ['speed', null]), quiz(600, [null])],
      }),
      thread(2, { topic: { topicId: 'motion', pinnedAt: 200 }, messages: [message(100, 'same')] }),
    ],
  },
  kbDrafts: [draft(1, 200), draft(2, 200), draft(3, 200)],
  studySets: [studySet('newer', 200, 2), studySet('older', 200, 2), studySet('same', 200, 2)],
  topics: [sampleTopic(1), sampleTopic(2)],
  openTests: [sampleOpenTest(1)],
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
  tutor: {
    provider: { provider: 'gemini', model: 'incoming', baseUrl: null },
    threads: [
      thread(1, {
        topic: { topicId: 'energy', pinnedAt: 201 },
        messages: [message(100, 'changed'), message(200, 'added')],
        quizzes: [quiz(400, ['path', 'path', 'speed']), quiz(500, ['path'])],
      }),
      thread(2, { topic: { topicId: 'energy', pinnedAt: 199 }, messages: [message(100, 'other')] }),
      thread(3, {
        topic: { topicId: 'energy', pinnedAt: 1 },
        messages: [message(100, 'new')],
        quizzes: [quiz(101, [null, 'path'])],
      }),
    ],
  },
  kbDrafts: [
    draft(1, 199, 'chemistry'),
    draft(2, 200, 'chemistry'),
    draft(3, 201, 'chemistry'),
    draft(4, 1, 'chemistry'),
  ],
  studySets: [
    studySet('older', 199, 1),
    studySet('same', 200, 1),
    studySet('newer', 201, 1),
    studySet('added', 1, 1),
  ],
  topics: [
    sampleTopic(1, { title: 'Starszy', updatedAt: 199 }),
    sampleTopic(2, {
      title: 'Nowszy',
      updatedAt: 201,
      files: [sampleTopicFile('a.pdf', 300), sampleTopicFile('b.pdf', 300)],
      map: sampleTopicMap(2, [], 201),
    }),
    sampleTopic(3, { updatedAt: 1 }),
  ],
  openTests: [sampleOpenTest(1, { finishedAt: 999 }), sampleOpenTest(2, { finishedAt: 300 })],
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
        tutor: {
          provider: local.tutor.provider,
          threads: [
            thread(1, {
              topic: { topicId: 'energy', pinnedAt: 201 },
              messages: [message(100, 'local'), message(200, 'added'), message(300, 'only here')],
              quizzes: [
                quiz(400, ['speed', 'path', 'speed']),
                quiz(500, ['path']),
                quiz(600, [null]),
              ],
            }),
            thread(2, {
              topic: { topicId: 'motion', pinnedAt: 200 },
              messages: [message(100, 'same')],
            }),
            ...file.tutor.threads.slice(2),
          ],
        },
        kbDrafts: [
          draft(4, 1, 'chemistry'),
          draft(3, 201, 'chemistry'),
          draft(1, 200),
          draft(2, 200),
        ],
        studySets: [
          studySet('added', 1, 1),
          studySet('newer', 201, 1),
          studySet('older', 200, 2),
          studySet('same', 200, 2),
        ],
        topics: [
          sampleTopic(1),
          sampleTopic(2, {
            title: 'Nowszy',
            updatedAt: 201,
            files: [
              sampleTopicFile(),
              sampleTopicFile('a.pdf', 300),
              sampleTopicFile('b.pdf', 300),
            ],
            map: sampleTopicMap(2, [], 201),
          }),
          sampleTopic(3, { updatedAt: 1 }),
        ],
        openTests: [sampleOpenTest(2, { finishedAt: 300 }), sampleOpenTest(1)],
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
    let statements = 0;
    const counting: LocalDatabase = {
      ...complete,
      execute: (query, values) => {
        statements += 1;
        return complete.execute(query, values);
      },
    };
    await importSnapshot(counting, file);
    const expected = await readSnapshot(complete, NOW);
    // 17 rows of study data and settings, 3 threads, 4 messages, 6 quiz questions, 1 provider,
    // 4 drafts, 4 study sets, 3 topics, 4 files, 3 maps, 2 open-ended tests.
    expect(statements).toBe(51);
    // Going back is much faster than a new database for each statement.
    const database = await databaseWith(local);
    await database.execute('SAVEPOINT untouched');
    for (let allowed = 0; allowed < statements; allowed += 1) {
      await database.execute('ROLLBACK TO untouched');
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
      threads: { added: 1, updated: 1, kept: 1 },
      drafts: { added: 1, updated: 1, kept: 2 },
      studySets: { added: 1, updated: 1, kept: 2 },
      topics: { added: 1, updated: 1, kept: 1 },
      openTests: { added: after.openTests.length - before.openTests.length, kept: 1 },
      replacedSets: [before.studySets.find(({ subject }) => subject.id === 'newer')?.subject.title],
      settings: {
        added: Object.keys(after.settings).length - Object.keys(before.settings).length,
        // The language and the provider of the Tutor.
        kept: 2,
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
    expect(after.tutor.threads).toHaveLength(before.tutor.threads.length + 1);
    const threadsAfter = new Set(after.tutor.threads.map((item) => JSON.stringify(item)));
    const changedThreads = before.tutor.threads.filter(
      (item) => !threadsAfter.has(JSON.stringify(item)),
    );
    expect(changedThreads).toHaveLength(1);
    expect(after.kbDrafts.map(({ id, subjectId }) => [id.at(-1), subjectId])).toEqual([
      ['4', 'chemistry'],
      ['3', 'chemistry'],
      ['1', 'physics'],
      ['2', 'physics'],
    ]);
    expect(
      after.studySets.map(({ subject, flashcards }) => [subject.id, flashcards.length]),
    ).toEqual([
      ['added', 1],
      ['newer', 1],
      ['older', 2],
      ['same', 2],
    ]);
    expect(after.topics.map(({ title, files }) => [title, files.length])).toEqual([
      ['Ruch jednostajny', 1],
      ['Nowszy', 3],
      ['Ruch jednostajny', 1],
    ]);
    expect(after.tutor.provider).toEqual(before.tutor.provider);
    expect(previewImport(after, file)).toMatchObject({
      progress: { added: 0, updated: 0, kept: 5 },
      attempts: { added: 0, kept: 2 },
      entries: { added: 0, updated: 0, kept: 4 },
      checks: { added: 0, kept: 2 },
      threads: { added: 0, updated: 0, kept: 3 },
      drafts: { added: 0, updated: 0, kept: 4 },
      studySets: { added: 0, updated: 0, kept: 4 },
      topics: { added: 0, updated: 0, kept: 3 },
      openTests: { added: 0, kept: 2 },
      settings: { added: 0, kept: 3 },
    });
  });

  it('takes over the provider settings of the Tutor when none are here', async () => {
    const database = await databaseWith(snapshot({}));
    expect(previewImport(await readSnapshot(database, NOW), file).settings.added).toBe(3);
    await importSnapshot(database, file);
    expect((await readSnapshot(database, NOW)).tutor).toEqual(file.tutor);
  });
});

describe('readSnapshot', () => {
  it('hides an API key that an earlier version of the app has saved', async () => {
    const key = 'sk-proj-a1b2c3d4e5f6g7h8i9';
    const database = await databaseWith(file);
    await database.execute('UPDATE organizer_entries SET note = ?', [`sala ${key}`]);
    await database.execute('UPDATE exercise_attempts SET unit = ?', [key]);
    await database.execute("INSERT INTO settings (key, value) VALUES (? || '-name', ?)", [
      key,
      key,
    ]);
    await database.execute("UPDATE kb_drafts SET content = json_set(content, '$.exercise.id', ?)", [
      `zadanie ${key}`,
    ]);
    await database.execute('UPDATE kb_flashcards SET answer_pl = ?', [`odpowiedź ${key}`]);
    await database.execute("UPDATE kb_topics SET content = json_set(content, '$.body.pl', ?)", [
      `temat:\n${key}`,
    ]);
    const read = JSON.stringify(await readSnapshot(database, NOW));
    expect(read).toContain('sala [REDACTED]');
    expect(read).toContain('zadanie [REDACTED]');
    expect(read).toContain('odpowiedź [REDACTED]');
    expect(read).toContain('temat:\\n[REDACTED]');
    expect(read).not.toContain(key);
  });

  it('hides an API key in the name of an imported setting', async () => {
    const database = await databaseWith(snapshot({}));
    const settings = { 'sk-proj-a1b2c3d4e5f6g7h8i9': 'x' };
    await importSnapshot(database, snapshot({ settings }));
    expect(await database.select('SELECT * FROM settings')).toEqual([
      { key: '[REDACTED]', value: 'x' },
    ]);
  });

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
      tutor: {
        ...file.tutor,
        threads: [...file.tutor.threads].reverse().map((item) => ({
          ...item,
          messages: [...item.messages].reverse(),
          quizzes: [...item.quizzes].reverse(),
        })),
      },
      kbDrafts: [...file.kbDrafts].reverse(),
      studySets: [...file.studySets].reverse(),
      topics: [...file.topics]
        .reverse()
        .map((topic) => ({ ...topic, files: [...topic.files].reverse() })),
      openTests: [...file.openTests].reverse(),
    });
    const exportOf = async (content: Snapshot) =>
      serializeSnapshot(await readSnapshot(await databaseWith(content), NOW));
    expect(await exportOf(reversed)).toBe(await exportOf(file));
  });
});
