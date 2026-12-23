import { expect, it } from 'vitest';
import { civilDate, clockTime } from '../domain/calendar/civil-date';
import { cardsOf, flashcardCardId } from '../domain/cards/cards';
import { mapSubjectId } from '../domain/course/topic';
import { recordAnswer } from '../domain/exercises/attempt';
import { drawTask } from '../domain/exercises/task';
import type { Rating } from '../domain/fsrs/fsrs-state';
import {
  createEntry,
  type EntryDraft,
  entryTaskId,
  type OrganizerChange,
  topicTaskId,
  withCompletion,
} from '../domain/organizer/entry';
import { type CardProgress, progressOf, recordReview } from '../domain/progress/card-progress';
import { parseSnapshot, type Snapshot, serializeSnapshot } from '../domain/snapshot/snapshot';
import type { ProviderSettings } from '../domain/tutor/provider';
import type {
  QuizQuestion,
  TutorChange,
  TutorMessage,
  TutorRequest,
  TutorThread,
} from '../domain/tutor/thread';
import { starterSubjects } from '../kb/starter-subjects';
import { saveGradedAnswer } from '../storage/attempts';
import { importTopic } from '../storage/course-topics';
import { saveKbDraft } from '../storage/kb-drafts';
import { saveOpenTest } from '../storage/open-tests';
import { readOrganizer, saveOrganizerChange } from '../storage/organizer';
import { readProgress, saveProgress } from '../storage/progress';
import { saveSetting } from '../storage/settings';
import { importSnapshot, readSnapshot } from '../storage/snapshot';
import { saveStudySet } from '../storage/study-sets';
import { saveStarterSubjects } from '../storage/subjects';
import { saveProvider, saveTutorChange } from '../storage/tutor';
import { fixedClock } from './fixed-clock';
import { inMemoryDatabase } from './in-memory-database';
import { emptyExerciseDraft, sampleKbDrafts } from './sample-kb-drafts';
import { sampleOpenTest } from './sample-open-tests';
import { sampleStudySet, studySubject } from './sample-study-set';
import { sampleTopic, sampleTopicFile } from './sample-topics';
import { seededRandom } from './seeded-random';

const THREAD_ID = '5e2a9d04-7b3c-4d18-a6f1-83c0b5e7f942';
const OTHER_THREAD_ID = 'f0c86b1e-29d7-4a05-b3c4-6e1d90a7258f';
const PROVIDER: ProviderSettings = {
  provider: 'lm-studio',
  model: 'qwen/qwen3-8b',
  baseUrl: 'http://localhost:1234/v1',
};

const asks = (request: TutorRequest, text: string, sentAt: number): TutorMessage => ({
  role: 'student',
  request,
  text,
  sentAt,
});
const replies = (text: string, sentAt: number): TutorMessage => ({
  role: 'tutor',
  request: null,
  text,
  sentAt,
});

const MESSAGES = [
  asks('question', 'Zażółć gęślą jaźń: czym jest "p-value"? 🤔', 1001),
  replies('To prawdopodobieństwo…\n\n- α = 0,05\n- 👩🏽‍🔬 badanie', 1002),
  asks('simpler', '', 1003),
  replies('Prościej: to miara zaskoczenia.', 1004),
  asks('example', '', 1005),
  replies('Rzucasz monetą 🪙…', 1006),
  asks('analogy', '', 1007),
  replies("To jak alarm, który bywa 'fałszywy' \\ zbyt czuły.", 1008),
];

const P_VALUE: QuizQuestion = {
  termId: 'p-value',
  optionIds: ['sample', 'p-value', 'dropped-term'],
  chosenId: null,
};
const SAMPLE: QuizQuestion = {
  termId: 'sample',
  optionIds: ['sample', 'p-value'],
  chosenId: null,
};

const EMPTY_THREAD: TutorThread = {
  id: THREAD_ID,
  subjectId: 'statistics',
  startedAt: 1000,
  topic: null,
  messages: [],
  quizzes: [],
};

const threadId = THREAD_ID;
const TUTOR_CHANGES: readonly TutorChange[] = [
  { type: 'start-thread', thread: { ...EMPTY_THREAD, id: OTHER_THREAD_ID, startedAt: 2000 } },
  { type: 'start-thread', thread: EMPTY_THREAD },
  ...MESSAGES.map((message) => ({ type: 'add-message', threadId, message }) as const),
  { type: 'pin-topic', threadId, topic: { topicId: 'hypothesis-testing', pinnedAt: 1002 } },
  { type: 'start-quiz', threadId, quiz: { askedAt: 1009, questions: [P_VALUE] } },
  { type: 'answer-quiz', threadId, askedAt: 1009, position: 0, chosenId: 'sample' },
  { type: 'start-quiz', threadId, quiz: { askedAt: 1010, questions: [P_VALUE, SAMPLE] } },
  { type: 'answer-quiz', threadId, askedAt: 1010, position: 0, chosenId: 'p-value' },
];

// Lives here because it joins src/kb/ and src/storage/, which may not import each other.
async function fullDatabase(): Promise<Snapshot> {
  const clock = fixedClock('2026-01-01T08:15:30.123Z');
  const random = seededRandom(7);
  const ratings: Rating[] = ['again', 'hard', 'good', 'easy'];
  const original = inMemoryDatabase();
  await saveStarterSubjects(original, starterSubjects());
  await saveSetting(original, 'theme', 'dark');
  await saveSetting(original, 'locale', 'pl');

  const study = async (subjectId: string, cardId: string) => {
    let progress: CardProgress | null = null;
    for (let review = 0; review < 6; review += 1) {
      const rating = ratings[Math.floor(random() * ratings.length)] ?? 'good';
      progress = recordReview({ subjectId, cardId }, progress, rating, clock.now());
      await saveProgress(original, progress);
      clock.advanceDays(Math.floor(random() * 1000) / 100);
    }
  };
  const cards = starterSubjects().flatMap((subject) =>
    cardsOf(studySubject(subject)).map((card) => [subject.id, card.id] as const),
  );
  for (const [subjectId, cardId] of cards) await study(subjectId, cardId);
  await study('statistics', 'topic:dropped-from-the-kb');
  await study('subject-dropped-from-the-kb', 'node:some-node');
  await saveProgress(original, {
    subjectId: 'statistics',
    cardId: 'term:awkward-floats',
    mastery: 0.1 + 0.2,
    reviewCount: 1,
    fsrs: { stability: 1.8138734630502207, difficulty: 10 / 3, reviewedAt: clock.now() },
  });

  const exercises = starterSubjects().flatMap((subject) =>
    subject.exercises.map((exercise) => ({ subjectId: subject.id, exercise })),
  );
  for (const { subjectId, exercise } of exercises) {
    for (let variant = 1; variant <= 4; variant += 1) {
      const task = drawTask(exercise, variant);
      if (task === null) throw new Error('expected a task');
      const progress = progressOf(await readProgress(original), subjectId);
      const answer = { value: task.result + (variant % 2 === 0 ? 0 : 100 / 3), unit: '' };
      const input = { subjectId, task, answer, hintsUsed: variant - 1, isRetry: false };
      await saveGradedAnswer(original, recordAnswer(input, progress, clock.now()));
      clock.advanceDays(Math.floor(random() * 1000) / 100);
    }
  }

  const friday = civilDate(2026, 12, 25);
  if (friday === null) throw new Error('expected a real day');
  const exam: EntryDraft = {
    subjectId: 'statistics',
    kind: 'exam',
    note: 'sala 12, żółty "zeszyt"',
    date: friday,
    time: clockTime(10, 0),
    weight: 60,
  };
  const ownDeadline: EntryDraft = {
    ...exam,
    subjectId: null,
    kind: 'deadline',
    note: '',
    time: null,
  };
  const examEntry = createEntry(exam, '0b9f3c52-6d1e-4c8a-9f07-2a5d8e41c3b6', clock.now());
  const deadlineEntry = withCompletion(
    createEntry(ownDeadline, 'c41d7e90-15ab-4f32-8b6e-97f0a2d35e18', clock.now()),
    true,
    clock.now(),
  );
  const changes: OrganizerChange[] = [
    { type: 'save-entry', entry: examEntry },
    { type: 'save-entry', entry: deadlineEntry },
    {
      type: 'check',
      check: { day: friday, taskId: topicTaskId('statistics', 'hypothesis-testing') },
    },
    { type: 'check', check: { day: friday, taskId: entryTaskId(deadlineEntry.id) } },
  ];
  for (const change of changes) await saveOrganizerChange(original, change);

  for (const change of TUTOR_CHANGES) await saveTutorChange(original, change);
  await saveProvider(original, PROVIDER);

  const drafts = [
    ...sampleKbDrafts('statistics'),
    emptyExerciseDraft('subject-dropped-from-the-kb'),
  ];
  for (const draft of drafts) await saveKbDraft(original, draft);

  const studySets = [sampleStudySet('optics', clock.now()), sampleStudySet('physics', 0)];
  for (const set of studySets) await saveStudySet(original, set);
  await study('optics', flashcardCardId('c1'));

  const topics = [
    sampleTopic(1, { files: [sampleTopicFile('a.md', 1), sampleTopicFile('b.pdf', 2)] }),
    sampleTopic(2, { label: '', files: [], map: null }),
    sampleTopic(3, { subjectId: 'subject-dropped-from-the-kb' }),
  ];
  for (const topic of topics) await importTopic(original, topic);

  const openTests = [
    sampleOpenTest(1, { finishedAt: clock.now() }),
    sampleOpenTest(2, { subjectId: 'subject-dropped-from-the-kb', madeBy: 'device', locale: 'en' }),
  ];
  for (const test of openTests) await saveOpenTest(original, test);

  const snapshot = await readSnapshot(original, clock.now());
  expect(snapshot.subjects).toHaveLength(2);
  expect(snapshot.progress).toHaveLength(cards.length + 4 + exercises.length);
  expect(snapshot.attempts).toHaveLength(4 * exercises.length);
  expect(snapshot.organizer).toEqual({
    entries: [deadlineEntry, examEntry],
    checks: [
      { day: friday, taskId: 'entry:c41d7e90-15ab-4f32-8b6e-97f0a2d35e18' },
      { day: friday, taskId: 'topic:statistics/hypothesis-testing' },
    ],
  });
  expect(snapshot.tutor).toEqual({
    provider: PROVIDER,
    threads: [
      {
        id: THREAD_ID,
        subjectId: 'statistics',
        startedAt: 1000,
        topic: { topicId: 'hypothesis-testing', pinnedAt: 1002 },
        messages: MESSAGES,
        quizzes: [
          { askedAt: 1009, questions: [{ ...P_VALUE, chosenId: 'sample' }] },
          { askedAt: 1010, questions: [{ ...P_VALUE, chosenId: 'p-value' }, SAMPLE] },
        ],
      },
      { ...EMPTY_THREAD, id: OTHER_THREAD_ID, startedAt: 2000 },
    ],
  });
  expect(snapshot.kbDrafts).toEqual(drafts);
  expect(snapshot.studySets).toEqual(studySets);
  expect(snapshot.topics).toEqual(topics);
  expect(snapshot.openTests).toEqual(openTests);
  expect(snapshot.progress.map(({ cardId }) => cardId)).toContain('flashcard:c1');
  return snapshot;
}

async function restore(json: string): Promise<Snapshot> {
  const parsed = parseSnapshot(json);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  const restored = inMemoryDatabase();
  await importSnapshot(restored, parsed.snapshot);
  return readSnapshot(restored, Date.parse(parsed.snapshot.exportedAt));
}

it('restores a full database from its own export', async () => {
  const snapshot = await fullDatabase();
  expect(await restore(serializeSnapshot(snapshot))).toEqual(snapshot);
});

it('keeps everything that each version of the file can hold, also when exported again', async () => {
  const full = await fullDatabase();
  const { schemaVersion: _version, openTests: _tests, ...withoutTests } = full;
  const { topics: _topics, ...withoutTopics } = withoutTests;
  const { exportedAt, settings, subjects, progress, attempts, organizer, tutor, kbDrafts } = full;
  const content = { exportedAt, settings, subjects };
  const topicProgress = progress.filter(({ cardId }) => cardId.startsWith('topic:'));
  expect(topicProgress.length).toBeGreaterThan(1);

  const noTutor = { provider: null, threads: [] };
  const noOrganizer = { entries: [], checks: [] };
  const version8: Snapshot = { ...full, openTests: [] };
  const version7: Snapshot = { ...version8, topics: [] };
  const version6: Snapshot = { ...version7, studySets: [] };
  const version5: Snapshot = { ...version6, kbDrafts: [] };
  const version4: Snapshot = { ...version5, tutor: noTutor };
  const version3: Snapshot = { ...version4, organizer: noOrganizer };
  const version2: Snapshot = { ...version3, attempts: [] };
  const files: readonly { file: object; expected: Snapshot }[] = [
    {
      file: {
        schemaVersion: 1,
        ...content,
        progress: topicProgress.map(({ cardId, ...review }) => ({
          topicId: cardId.slice('topic:'.length),
          ...review,
        })),
      },
      expected: { ...version2, progress: topicProgress },
    },
    { file: { schemaVersion: 2, ...content, progress }, expected: version2 },
    { file: { schemaVersion: 3, ...content, progress, attempts }, expected: version3 },
    { file: { schemaVersion: 4, ...content, progress, attempts, organizer }, expected: version4 },
    {
      file: { schemaVersion: 5, ...content, progress, attempts, organizer, tutor },
      expected: version5,
    },
    {
      file: { schemaVersion: 6, ...content, progress, attempts, organizer, tutor, kbDrafts },
      expected: version6,
    },
    { file: { schemaVersion: 7, ...withoutTopics }, expected: version7 },
    { file: { schemaVersion: 8, ...withoutTests }, expected: version8 },
    { file: full, expected: full },
  ];
  expect(files.map(({ file }) => file)).toMatchObject(
    [1, 2, 3, 4, 5, 6, 7, 8, 9].map((schemaVersion) => ({ schemaVersion })),
  );
  for (const { file, expected } of files) {
    const restored = await restore(JSON.stringify(file));
    expect(restored.schemaVersion).toBe(9);
    expect(restored).toEqual(expected);
    expect(await restore(serializeSnapshot(restored))).toEqual(restored);
  }
});

it('keeps everything that a student does with the map of a topic', async () => {
  const database = inMemoryDatabase();
  const topic = sampleTopic();
  await importTopic(database, topic);
  const subjectId = mapSubjectId(topic.id);
  const review = { subjectId, cardId: flashcardCardId('c1') };
  await saveProgress(database, recordReview(review, null, 'good', 100));
  const exercise = topic.map?.set.subject.exercises[0];
  const task = exercise === undefined ? null : drawTask(exercise, 1);
  if (task === null) throw new Error('expected a task');
  const answer = { value: task.result + 1000, unit: '' };
  const input = { subjectId, task, answer, hintsUsed: 0, isRetry: false };
  await saveGradedAnswer(database, recordAnswer(input, new Map(), 200));
  const thread = { ...EMPTY_THREAD, subjectId };
  await saveTutorChange(database, { type: 'start-thread', thread });
  await saveTutorChange(database, {
    type: 'pin-topic',
    threadId,
    topic: { topicId: 'motion', pinnedAt: 1002 },
  });
  const day = civilDate(2026, 12, 25);
  if (day === null) throw new Error('expected a real day');
  const check = { day, taskId: topicTaskId(subjectId, 'motion') };
  await saveOrganizerChange(database, { type: 'check', check });

  const snapshot = await readSnapshot(database, 300);
  expect(new Set(snapshot.progress.map((item) => item.subjectId))).toEqual(new Set([subjectId]));
  expect(snapshot.attempts).toMatchObject([{ subjectId, outcome: 'wrong-value' }]);
  expect(snapshot.tutor.threads).toMatchObject([{ subjectId, topic: { topicId: 'motion' } }]);
  expect(await readOrganizer(database)).toEqual({ entries: [], checks: [check] });
  expect(await restore(serializeSnapshot(snapshot))).toEqual(snapshot);
});

const text = (value: unknown) => `'${String(value).replaceAll("'", "''")}'`;
const json = (value: unknown) => text(JSON.stringify(value));

/** One row of each kind that version 9 of the database can hold. */
function rowsOfVersion9() {
  const [draft] = sampleKbDrafts('statistics');
  if (draft === undefined) throw new Error('expected a draft');
  const { id, subjectId, updatedAt } = draft;
  const { subject, flashcards } = sampleStudySet('optics', 5);
  const [own] = starterSubjects();
  if (own === undefined) throw new Error('expected a starter subject');
  const sql = `
      INSERT INTO settings VALUES ('locale', 'pl');
      INSERT INTO subjects VALUES (${text(own.id)}, ${json(own)});
      INSERT INTO card_progress VALUES ('optics', 'flashcard:c1', 0.5, 1, 2.5, 5, 100);
      INSERT INTO organizer_entries VALUES
        ('0b9f3c52-6d1e-4c8a-9f07-2a5d8e41c3b6', 'optics', 'exam', 'żółć', '2026-12-25', NULL, 60, 0, 7);
      INSERT INTO tutor_threads VALUES (${text(THREAD_ID)}, 'optics', 1000, NULL, NULL);
      INSERT INTO kb_drafts VALUES
        (${text(id)}, ${text(subjectId)}, ${text(draft.content.kind)}, ${json(draft.content)}, ${updatedAt});
      INSERT INTO applied_study_sets VALUES (${json(subject)}, ${json(flashcards)}, 5);`;
  const content = {
    settings: { locale: 'pl' },
    subjects: [own],
    progress: [{ subjectId: 'optics', cardId: 'flashcard:c1', reviewCount: 1 }],
    organizer: { entries: [{ note: 'żółć' }] },
    tutor: { threads: [{ id: THREAD_ID }] },
    kbDrafts: [draft],
    studySets: [sampleStudySet('optics', 5)],
  };
  return { sql, content };
}

it('adds the topics to a database from before them and keeps every row', async () => {
  const { sql, content } = rowsOfVersion9();
  const database = inMemoryDatabase({ '0009_intake_draft.sql': sql });
  const before = await readSnapshot(database, 300);
  expect(before).toMatchObject({ ...content, topics: [], openTests: [] });
  const topic = sampleTopic(1, { subjectId: 'optics' });
  await importTopic(database, topic);
  expect(await readSnapshot(database, 300)).toEqual({ ...before, topics: [topic] });
});

it('adds the open-ended tests to a database from before them and keeps every row', async () => {
  const { sql, content } = rowsOfVersion9();
  const topic = sampleTopic(1, { subjectId: 'optics' });
  const [file] = topic.files;
  if (file === undefined || topic.map === null) throw new Error('expected a file and a map');
  const { subject, flashcards } = topic.map.set;
  const database = inMemoryDatabase({
    '0009_intake_draft.sql': sql,
    '0010_course_topics.sql': `
      INSERT INTO course_topics VALUES
        (${text(topic.id)}, 'optics', ${text(topic.label)}, ${text(topic.title)}, 1, 200);
      INSERT INTO topic_files VALUES
        (${text(topic.id)}, ${text(file.name)}, 'pptx', ${json(file.pages)}, 200);
      INSERT INTO topic_maps VALUES (${text(topic.id)}, 'device', ${json(topic.map.sources)},
        ${json(subject)}, ${json(flashcards)}, 200);`,
  });
  const before = await readSnapshot(database, 300);
  expect(before).toMatchObject({ ...content, topics: [topic], openTests: [] });
  const test = await saveOpenTest(database, sampleOpenTest(1, { subjectId: 'optics' }));
  expect(await readSnapshot(database, 300)).toEqual({ ...before, openTests: [test] });
});
