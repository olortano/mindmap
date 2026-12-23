import { describe, expect, it } from 'vitest';
import { emptyExerciseDraft, sampleKbDrafts } from '../../testing/sample-kb-drafts';
import { openTestId, sampleOpenTest } from '../../testing/sample-open-tests';
import { sampleStudySet } from '../../testing/sample-study-set';
import { sampleSubject } from '../../testing/sample-subject';
import { sampleTopic, sampleTopicFile, sampleTopicMap } from '../../testing/sample-topics';
import { civilDate, clockTime } from '../calendar/civil-date';
import type { TopicRecord } from '../course/topic';
import type { ExerciseAttempt } from '../exercises/attempt';
import type { KbDraft } from '../kb-contrib/draft';
import type { StudySet } from '../kb-intake/study-set';
import type { Organizer, OrganizerEntry, StudyCheck } from '../organizer/entry';
import type { CardProgress } from '../progress/card-progress';
import type { TutorData, TutorThread } from '../tutor/thread';
import { parseSnapshot, previewImport, type Snapshot, serializeSnapshot } from './snapshot';

const progress = (cardId: string, reviewedAt = 1_767_225_600_000): CardProgress => ({
  subjectId: 'physics',
  cardId,
  mastery: 0.1 + 0.2,
  reviewCount: 3,
  fsrs: { stability: 2.3065, difficulty: 2.118103970459015, reviewedAt },
});

const attempt = (change: Partial<ExerciseAttempt> = {}): ExerciseAttempt => ({
  subjectId: 'physics',
  exerciseId: 'average-speed',
  answeredAt: 1_767_225_600_000,
  variant: 3,
  answer: 0.1 + 0.2,
  unit: 'm/s',
  outcome: 'wrong-value',
  hintsUsed: 1,
  cardId: 'exercise:average-speed',
  ...change,
});

const EXAM_ID = '0b9f3c52-6d1e-4c8a-9f07-2a5d8e41c3b6';
const DEADLINE_ID = 'c41d7e90-15ab-4f32-8b6e-97f0a2d35e18';

const day = (year: number, month: number, dayOfMonth: number) => {
  const date = civilDate(year, month, dayOfMonth);
  if (date === null) throw new Error('expected a real day');
  return date;
};

const entry = (change: Partial<OrganizerEntry> = {}): OrganizerEntry => ({
  id: EXAM_ID,
  subjectId: 'physics',
  kind: 'exam',
  note: 'sala 12',
  date: day(2026, 12, 25),
  time: clockTime(10, 0),
  weight: 60,
  isCompleted: false,
  updatedAt: 1_767_225_600_000,
  ...change,
});

const check = (taskId: string, date = day(2026, 12, 20)): StudyCheck => ({ day: date, taskId });

const THREAD_ID = '5e2a9d04-7b3c-4d18-a6f1-83c0b5e7f942';

const thread = (change: Partial<TutorThread> = {}): TutorThread => ({
  id: THREAD_ID,
  subjectId: 'physics',
  startedAt: 100,
  topic: { topicId: 'motion', pinnedAt: 110 },
  messages: [
    { role: 'student', request: 'question', text: 'Czym jest prędkość?', sentAt: 100 },
    { role: 'tutor', request: null, text: 'To…', sentAt: 110 },
  ],
  quizzes: [
    {
      askedAt: 120,
      questions: [
        { termId: 'path', optionIds: ['speed', 'path'], chosenId: 'speed' },
        { termId: 'speed', optionIds: ['speed', 'path'], chosenId: null },
      ],
    },
  ],
  ...change,
});

const tutor = (): TutorData => ({
  provider: { provider: 'custom', model: 'm', baseUrl: 'https://example.com/v1' },
  threads: [thread()],
});

const sample = (): Snapshot => ({
  schemaVersion: 9,
  exportedAt: '2026-01-31T12:00:00.000Z',
  settings: { locale: 'pl' },
  subjects: [sampleSubject()],
  progress: [
    progress('topic:motion'),
    progress('node:dropped'),
    progress('exercise:average-speed'),
    progress('flashcard:c1'),
  ],
  attempts: [
    attempt(),
    attempt({ answeredAt: 1_767_225_600_001, unit: '', outcome: 'correct', cardId: null }),
  ],
  organizer: {
    entries: [
      entry(),
      entry({
        id: DEADLINE_ID,
        subjectId: null,
        kind: 'deadline',
        note: '',
        time: null,
        weight: 1,
        isCompleted: true,
      }),
    ],
    checks: [check('topic:physics/motion'), check(`entry:${DEADLINE_ID}`)],
  },
  tutor: tutor(),
  kbDrafts: [...sampleKbDrafts(), emptyExerciseDraft()],
  studySets: [sampleStudySet('optics'), sampleStudySet('physics')],
  topics: [sampleTopic(1), sampleTopic(2, { label: '', files: [], map: null })],
  openTests: [sampleOpenTest(1), sampleOpenTest(2, { madeBy: 'device' })],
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
  it('round-trips every field, including progress on a card the file does not have', () => {
    const snapshot = sample();
    expect(parseSnapshot(serializeSnapshot(snapshot))).toEqual({ ok: true, snapshot });
  });

  it('writes readable JSON that ends with a newline', () => {
    expect(serializeSnapshot(sample())).toMatch(/^\{\n {2}"schemaVersion": 9,\n[\s\S]*\n\}\n$/);
  });

  it('accepts an export of an empty database', () => {
    const empty: Snapshot = {
      ...sample(),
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
    };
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
    ['{"schemaVersion": 10, "cards": []}', 'schemaVersion unsupported-version'],
    ['{"schemaVersion": "9"}', 'schemaVersion unsupported-version'],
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
    ['progress.1.cardId', 'topic:motion', 'progress[1] duplicate'],
    ['progress.1.cardId', 'motion', 'progress[1].cardId bad-format'],
    ['progress.1.cardId', 'quiz:motion', 'progress[1].cardId bad-format'],
    ['progress.1.cardId', `node:${'a'.repeat(65)}`, 'progress[1].cardId bad-format'],
    ['progress.1.topicId', 'motion', 'progress[1].topicId unknown-field'],
    ['attempts', undefined, 'attempts missing'],
    ['attempts.0.cardId', null, 'attempts[0].cardId missing'],
    ['attempts.0.cardId', 'exercise:other', 'attempts[0].cardId out-of-range'],
    ['attempts.0.subjectId', 'chemistry', 'attempts[0].cardId out-of-range'],
    ['attempts.1.cardId', 'exercise:other', 'attempts[1].cardId out-of-range'],
    ['attempts.1.cardId', 'topic:motion', 'attempts[1].cardId bad-format'],
    ['attempts.1.answeredAt', 1_767_225_600_000, 'attempts[1] duplicate'],
    ['attempts.1.answeredAt', -1, 'attempts[1].answeredAt out-of-range'],
    ['attempts.1.variant', 0, 'attempts[1].variant out-of-range'],
    ['attempts.1.hintsUsed', -1, 'attempts[1].hintsUsed out-of-range'],
    ['attempts.1.answer', null, 'attempts[1].answer wrong-type'],
    ['attempts.1.outcome', 'maybe', 'attempts[1].outcome out-of-range'],
    ['organizer', undefined, 'organizer missing'],
    ['organizer', [], 'organizer wrong-type'],
    ['organizer.plans', [], 'organizer.plans unknown-field'],
    ['organizer.entries', undefined, 'organizer.entries missing'],
    ['organizer.checks', undefined, 'organizer.checks missing'],
    ['organizer.entries.1.id', EXAM_ID, 'organizer.entries[1].id duplicate'],
    ['organizer.entries.0.id', EXAM_ID.toUpperCase(), 'organizer.entries[0].id bad-format'],
    ['organizer.entries.0.id', `${EXAM_ID}0`, 'organizer.entries[0].id bad-format'],
    ['organizer.entries.0.id', 'exam-1', 'organizer.entries[0].id bad-format'],
    ['organizer.entries.0.subjectId', 'Physics', 'organizer.entries[0].subjectId bad-format'],
    ['organizer.entries.0.subjectId', undefined, 'organizer.entries[0].subjectId missing'],
    ['organizer.entries.0.kind', 'party', 'organizer.entries[0].kind out-of-range'],
    ['organizer.entries.0.note', null, 'organizer.entries[0].note wrong-type'],
    ['organizer.entries.0.date', null, 'organizer.entries[0].date wrong-type'],
    ['organizer.entries.0.date', '2026-02-30', 'organizer.entries[0].date bad-format'],
    ['organizer.entries.0.date', '25.12.2026', 'organizer.entries[0].date bad-format'],
    ['organizer.entries.0.time', '24:00', 'organizer.entries[0].time bad-format'],
    ['organizer.entries.0.time', '9:00', 'organizer.entries[0].time bad-format'],
    ['organizer.entries.0.time', undefined, 'organizer.entries[0].time missing'],
    ['organizer.entries.0.weight', 0, 'organizer.entries[0].weight out-of-range'],
    ['organizer.entries.0.weight', 101, 'organizer.entries[0].weight out-of-range'],
    ['organizer.entries.0.weight', 33.3, 'organizer.entries[0].weight wrong-type'],
    ['organizer.entries.0.isCompleted', 1, 'organizer.entries[0].isCompleted wrong-type'],
    ['organizer.entries.0.updatedAt', -1, 'organizer.entries[0].updatedAt out-of-range'],
    ['organizer.entries.0.updatedAt', 1e16, 'organizer.entries[0].updatedAt out-of-range'],
    ['organizer.entries.0.risk', 'high', 'organizer.entries[0].risk unknown-field'],
    ['organizer.checks.0.day', '2026-04-31', 'organizer.checks[0].day bad-format'],
    ['organizer.checks.1.taskId', 'topic:physics/motion', 'organizer.checks[1] duplicate'],
    ...[
      'motion',
      'topic:motion',
      'topic:/motion',
      'topic:physics/',
      'topic:physics/motion/speed',
      'topic:Physics/motion',
      `topic:${'a'.repeat(65)}/motion`,
      `topic:physics/${'a'.repeat(65)}`,
      'entry:exam-1',
      `entry:${EXAM_ID}/motion`,
      `entry:${EXAM_ID.toUpperCase()}`,
    ].map((taskId): [string, unknown, string] => [
      'organizer.checks.0.taskId',
      taskId,
      'organizer.checks[0].taskId bad-format',
    ]),
    ['tutor', undefined, 'tutor missing'],
    ['tutor', [], 'tutor wrong-type'],
    ['tutor.provider.apiKey', 'secret', 'tutor.provider.apiKey unknown-field'],
    ['tutor.threads.0.id', 'thread-1', 'tutor.threads[0].id bad-format'],
    ['tutor.threads.0.messages.1.sentAt', 100, 'tutor.threads[0].messages[1].sentAt duplicate'],
    ['kbDrafts', undefined, 'kbDrafts missing'],
    ['kbDrafts', {}, 'kbDrafts wrong-type'],
    ['kbDrafts.1.id', sampleKbDrafts()[0]?.id, 'kbDrafts[1].id duplicate'],
    ['kbDrafts.0.id', 'draft-1', 'kbDrafts[0].id bad-format'],
    ['kbDrafts.0.subjectId', `sk-${'ab1'.repeat(10)}`, 'kbDrafts[0].subjectId bad-format'],
    ['kbDrafts.0.updatedAt', 1e16, 'kbDrafts[0].updatedAt out-of-range'],
    ['kbDrafts.0.content.kind', 'subject', 'kbDrafts[0].content.kind out-of-range'],
    ['kbDrafts.0.token', 'secret', 'kbDrafts[0].token unknown-field'],
    ['kbDrafts.1.content.term.token', 'secret', 'kbDrafts[1].content.term.token unknown-field'],
    ['studySets', undefined, 'studySets missing'],
    ['studySets', {}, 'studySets wrong-type'],
    ['studySets.1.subject.id', 'optics', 'studySets[1].subject.id duplicate'],
    ['studySets.0.subject.id', `sk-${'ab1'.repeat(10)}`, 'studySets[0].subject.id bad-format'],
    ['studySets.0.appliedAt', 1e16, 'studySets[0].appliedAt out-of-range'],
    ['studySets.0.bytes', 'JVBERi0', 'studySets[0].bytes unknown-field'],
    [
      'studySets.0.subject.topics.0.body.pl',
      ' ',
      'studySets[0].subject.topics[0].body.pl bad-format',
    ],
    [
      'studySets.0.subject.exercises.0.topicId',
      'x',
      'studySets[0].subject.exercises[0].topicId out-of-range',
    ],
    ['studySets.0.flashcards.0.topicId', 'x', 'studySets[0].flashcards[0].topicId out-of-range'],
    ['studySets.0.flashcards.1.id', 'c1', 'studySets[0].flashcards[1].id duplicate'],
    ['studySets.0.flashcards.0.id', 'C 1', 'studySets[0].flashcards[0].id bad-format'],
    [
      'studySets.0.flashcards.0.question.en',
      '\t',
      'studySets[0].flashcards[0].question.en bad-format',
    ],
    ['studySets.0.flashcards.0.answer', undefined, 'studySets[0].flashcards[0].answer missing'],
    ['topics', undefined, 'topics missing'],
    ['topics.1.id', sampleTopic(1).id, 'topics[1].id duplicate'],
    ['topics.0.title', ' ', 'topics[0].title bad-format'],
    ['topics.0.files.0.bytes', 'JVBERi0', 'topics[0].files[0].bytes unknown-field'],
    ['topics.0.map', sampleTopicMap(2), 'topics[0].map.set.subject.id out-of-range'],
    ['openTests', undefined, 'openTests missing'],
    ['openTests.1.id', openTestId(1), 'openTests[1].id duplicate'],
    ['openTests.0.answers.0.grade.score', 101, 'openTests[0].answers[0].grade.score out-of-range'],
    ['subjects.1', sampleSubject(), 'subjects[1].id duplicate'],
    [
      'subjects.0.mindMap.nodes.1.parentId',
      'motion',
      'subjects[0].mindMap.nodes[1].parentId out-of-range',
    ],
    ['subjects.0.schemaVersion', 1, 'subjects[0].schemaVersion unknown-field'],
    ['subjects.0.topics.1', sampleSubject().topics[0], 'subjects[0].topics[1].id duplicate'],
    ['subjects.0.exercises.0.constructor', 1, 'subjects[0].exercises[0].constructor unknown-field'],
  ])('names the path when %s is %j', (path, value, expected) => {
    expect(problemsAfter({ [path]: value })).toEqual([expected]);
  });

  it('accepts the longest names in a task, and the same task on two days', () => {
    const taskId = `topic:${'a'.repeat(64)}/${'b'.repeat(64)}`;
    const checks = [check(taskId), check(taskId, day(2026, 12, 21))];
    expect(problemsAfter({ 'organizer.checks': checks })).toEqual([]);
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
      'progress.1.cardId': 'topic:motion',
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

describe('files of earlier versions', () => {
  const head = (version: number) =>
    `{"schemaVersion": ${version}, "exportedAt": "2026-01-31T12:00:00.000Z", "settings": {"locale": "pl"}, "subjects": []`;
  const review =
    '"mastery": 0.6, "reviewCount": 3, "fsrs": {"stability": 2.3065, "difficulty": 2.5, "reviewedAt": 1767225600000}';
  const upgraded = (
    cardIds: readonly string[],
    attempts: readonly ExerciseAttempt[] = [],
    organizer: Organizer = { entries: [], checks: [] },
    tutor: TutorData = { provider: null, threads: [] },
    kbDrafts: readonly KbDraft[] = [],
    studySets: readonly StudySet[] = [],
    topics: readonly TopicRecord[] = [],
  ) => ({
    ok: true,
    snapshot: {
      schemaVersion: 9,
      exportedAt: '2026-01-31T12:00:00.000Z',
      settings: { locale: 'pl' },
      subjects: [],
      progress: cardIds.map((cardId) => ({
        subjectId: 'physics',
        cardId,
        mastery: 0.6,
        reviewCount: 3,
        fsrs: { stability: 2.3065, difficulty: 2.5, reviewedAt: 1_767_225_600_000 },
      })),
      attempts,
      organizer,
      tutor,
      kbDrafts,
      studySets,
      topics,
      openTests: [],
    },
  });

  it('reads version 1 as progress on the cards of its topics', () => {
    const file = `${head(1)}, "progress": [
      {"subjectId": "physics", "topicId": "motion", ${review}},
      {"subjectId": "physics", "topicId": "dropped-topic", ${review}}
    ]}`;
    expect(parseSnapshot(file)).toEqual(upgraded(['topic:motion', 'topic:dropped-topic']));
  });

  it('reads version 2 as a file without answers to exercises', () => {
    const file = `${head(2)}, "progress": [
      {"subjectId": "physics", "cardId": "topic:motion", ${review}},
      {"subjectId": "physics", "cardId": "node:path", ${review}}
    ]}`;
    expect(parseSnapshot(file)).toEqual(upgraded(['topic:motion', 'node:path']));
  });

  const version3 = (cardId: string) => `${head(3)}, "progress": [
      {"subjectId": "physics", "cardId": "exercise:average-speed", ${review}}
    ], "attempts": [
      {"subjectId": "physics", "exerciseId": "average-speed", "answeredAt": 1767225600000, "variant": 3,
       "answer": 2.5, "unit": "m/s", "outcome": "wrong-value", "hintsUsed": 1, "cardId": "${cardId}"}
    ]`;

  it('reads version 3 as a file with an empty organizer', () => {
    expect(parseSnapshot(`${version3('exercise:average-speed')}}`)).toEqual(
      upgraded(['exercise:average-speed'], [attempt({ answer: 2.5 })]),
    );
  });

  const version4 = (taskId: string) => `${version3('exercise:average-speed').replace('3', '4')},
    "organizer": {"entries": [
      {"id": "${EXAM_ID}", "subjectId": "physics", "kind": "exam", "note": "sala 12",
       "date": "2026-12-25", "time": "10:00", "weight": 60, "isCompleted": false,
       "updatedAt": 1767225600000}
    ], "checks": [{"day": "2026-12-20", "taskId": "${taskId}"}]}`;

  it('reads version 4 as a file without Tutor conversations', () => {
    expect(parseSnapshot(`${version4('topic:physics/motion')}}`)).toEqual(
      upgraded(['exercise:average-speed'], [attempt({ answer: 2.5 })], {
        entries: [entry()],
        checks: [check('topic:physics/motion')],
      }),
    );
  });

  const version5 = (topicId: string) => `${version4('topic:physics/motion').replace('4', '5')},
    "tutor": {"provider": null, "threads": [
      {"id": "${THREAD_ID}", "subjectId": "physics", "startedAt": 100,
       "topic": {"topicId": "${topicId}", "pinnedAt": 110}, "messages": [], "quizzes": []}
    ]}`;

  it('reads version 5 as a file without drafts for the knowledge base', () => {
    expect(parseSnapshot(`${version5('motion')}}`)).toEqual(
      upgraded(
        ['exercise:average-speed'],
        [attempt({ answer: 2.5 })],
        { entries: [entry()], checks: [check('topic:physics/motion')] },
        { provider: null, threads: [thread({ messages: [], quizzes: [] })] },
      ),
    );
  });

  const version6 = (id: string) => `${version5('motion').replace('5', '6')},
    "kbDrafts": ${JSON.stringify([{ ...emptyExerciseDraft(), id }])}`;

  it('reads version 6 as a file without study sets', () => {
    const draft = emptyExerciseDraft();
    expect(parseSnapshot(`${version6(draft.id)}}`)).toEqual(
      upgraded(
        ['exercise:average-speed'],
        [attempt({ answer: 2.5 })],
        { entries: [entry()], checks: [check('topic:physics/motion')] },
        { provider: null, threads: [thread({ messages: [], quizzes: [] })] },
        [draft],
      ),
    );
  });

  const version7 = (appliedAt: number) =>
    `${version6(emptyExerciseDraft().id).replace('6', '7')},
    "studySets": ${JSON.stringify([sampleStudySet('optics', appliedAt)])}`;

  it('reads version 7 as a file without topics of classes', () => {
    expect(parseSnapshot(`${version7(5)}}`)).toEqual(
      upgraded(
        ['exercise:average-speed'],
        [attempt({ answer: 2.5 })],
        { entries: [entry()], checks: [check('topic:physics/motion')] },
        { provider: null, threads: [thread({ messages: [], quizzes: [] })] },
        [emptyExerciseDraft()],
        [sampleStudySet('optics', 5)],
      ),
    );
  });

  const version8 = (title: string) =>
    `${version7(5).replace('7', '8')}, "topics": ${JSON.stringify([sampleTopic(1, { title })])}`;

  it('reads version 8 as a file without open-ended tests', () => {
    expect(parseSnapshot(`${version8('Ruch')}}`)).toEqual(
      upgraded(
        ['exercise:average-speed'],
        [attempt({ answer: 2.5 })],
        { entries: [entry()], checks: [check('topic:physics/motion')] },
        { provider: null, threads: [thread({ messages: [], quizzes: [] })] },
        [emptyExerciseDraft()],
        [sampleStudySet('optics', 5)],
        [sampleTopic(1, { title: 'Ruch' })],
      ),
    );
  });

  it('checks each version by its own rules', () => {
    const topics = ['motion', 'topic:motion', 'motion'].map(
      (topicId) => `{"subjectId": "physics", "topicId": "${topicId}", ${review}}`,
    );
    expect(problemsOf(`${head(1)}, "progress": [${topics.join()}]}`)).toEqual([
      'progress[1].topicId bad-format',
      'progress[2] duplicate',
    ]);
    expect(problemsOf(`${head(2)}, "progress": [], "attempts": []}`)).toEqual([
      'attempts unknown-field',
    ]);
    expect(problemsOf(`${version3('exercise:other')}}`)).toEqual([
      'attempts[0].cardId out-of-range',
    ]);
    expect(
      problemsOf(
        `${version3('exercise:average-speed')}, "organizer": {"entries": [], "checks": []}}`,
      ),
    ).toEqual(['organizer unknown-field']);
    expect(problemsOf(`${version4('motion')}}`)).toEqual(['organizer.checks[0].taskId bad-format']);
    expect(
      problemsOf(
        `${version4('topic:physics/motion')}, "tutor": {"provider": null, "threads": []}}`,
      ),
    ).toEqual(['tutor unknown-field']);
    expect(problemsOf(`${version5('Motion')}}`)).toEqual([
      'tutor.threads[0].topic.topicId bad-format',
    ]);
    expect(problemsOf(`${version5('motion')}, "kbDrafts": []}`)).toEqual([
      'kbDrafts unknown-field',
    ]);
    expect(problemsOf(`${version6('draft-1')}}`)).toEqual(['kbDrafts[0].id bad-format']);
    expect(problemsOf(`${version6(emptyExerciseDraft().id)}, "studySets": []}`)).toEqual([
      'studySets unknown-field',
    ]);
    expect(problemsOf(`${version7(-1)}}`)).toEqual(['studySets[0].appliedAt out-of-range']);
    expect(problemsOf(`${version7(5)}, "topics": []}`)).toEqual(['topics unknown-field']);
    expect(problemsOf(`${version8(' ')}}`)).toEqual(['topics[0].title bad-format']);
    expect(problemsOf(`${version8('Ruch')}, "openTests": []}`)).toEqual([
      'openTests unknown-field',
    ]);
  });
});

describe('previewImport', () => {
  it('counts what is new, what is later and what stays', () => {
    const draft = (id: string, updatedAt: number) => ({ ...emptyExerciseDraft(), id, updatedAt });
    const ownSet = (id: string) => {
      const set = sampleStudySet(id, 10);
      return { ...set, subject: { ...set.subject, title: { pl: `Mój ${id}`, en: `My ${id}` } } };
    };
    const current = {
      ...sample(),
      progress: ['a', 'b', 'c', 'e'].map((cardId) => progress(cardId, 10)),
      organizer: {
        entries: ['a', 'b', 'c'].map((id) => entry({ id, updatedAt: 10 })),
        checks: [check('topic:physics/motion')],
      },
      tutor: { provider: null, threads: ['a', 'b'].map((id) => thread({ id })) },
      kbDrafts: ['a', 'b', 'c'].map((id) => draft(id, 10)),
      studySets: ['a', 'b', 'c'].map((id) => ownSet(id)),
      openTests: [sampleOpenTest(1)],
    };
    const incoming = {
      ...sample(),
      settings: { locale: 'en', theme: 'dark', constructor: 'x' },
      subjects: [sampleSubject(), sampleSubject('chemistry')],
      progress: [
        progress('a', 9),
        progress('b', 10),
        progress('c', 11),
        progress('d', 1),
        { ...progress('e', 10), reviewCount: 9 },
      ],
      attempts: [attempt(), attempt({ answeredAt: 5 }), attempt({ exerciseId: 'other' })],
      organizer: {
        entries: [
          entry({ id: 'a', updatedAt: 9 }),
          entry({ id: 'b', updatedAt: 10, weight: 5 }),
          entry({ id: 'c', updatedAt: 11 }),
          entry({ id: 'd', updatedAt: 0 }),
          entry({ id: 'e', updatedAt: 0 }),
        ],
        checks: [
          check('topic:physics/motion'),
          check('topic:physics/motion', day(2026, 12, 21)),
          check('topic:physics/energy'),
        ],
      },
      tutor: {
        ...tutor(),
        threads: [
          thread({ id: 'a' }),
          thread({ id: 'b', topic: { topicId: 'energy', pinnedAt: 111 } }),
          thread({ id: 'c' }),
          thread({ id: 'd' }),
        ],
      },
      kbDrafts: [draft('a', 9), draft('b', 10), draft('c', 11), draft('d', 0)],
      studySets: [
        sampleStudySet('a', 9),
        sampleStudySet('b', 10),
        sampleStudySet('c', 11),
        sampleStudySet('d', 0),
        sampleStudySet('e', 0),
      ],
      openTests: [sampleOpenTest(1, { finishedAt: 999 }), sampleOpenTest(2), sampleOpenTest(3)],
    };
    expect(previewImport(current, incoming)).toEqual({
      subjects: { added: 1, kept: 1 },
      progress: { added: 1, updated: 2, kept: 2 },
      attempts: { added: 2, kept: 1 },
      entries: { added: 2, updated: 1, kept: 2 },
      checks: { added: 2, kept: 1 },
      threads: { added: 2, updated: 1, kept: 1 },
      drafts: { added: 1, updated: 1, kept: 2 },
      studySets: { added: 2, updated: 1, kept: 2 },
      topics: { added: 0, updated: 0, kept: 2 },
      openTests: { added: 2, kept: 1 },
      replacedSets: [current.studySets[2]?.subject.title],
      settings: { added: 2, kept: 2 },
    });
  });

  it.each<[string, 'added' | 'updated' | 'kept', TopicRecord]>([
    ['another topic', 'added', sampleTopic(2)],
    ['the same topic', 'kept', sampleTopic()],
    ['a later title', 'updated', sampleTopic(1, { updatedAt: 201 })],
    ['an earlier title', 'kept', sampleTopic(1, { title: 'x', updatedAt: 199 })],
    ['one more file', 'updated', sampleTopic(1, { files: [sampleTopicFile('a.pdf', 0)] })],
    ['a later file', 'updated', sampleTopic(1, { files: [sampleTopicFile(undefined, 201)] })],
    ['an earlier file', 'kept', sampleTopic(1, { files: [sampleTopicFile(undefined, 199)] })],
    ['a later map', 'updated', sampleTopic(1, { map: sampleTopicMap(1, [], 201) })],
    ['an earlier map', 'kept', sampleTopic(1, { map: sampleTopicMap(1, [], 199) })],
    ['no file and no map', 'kept', sampleTopic(1, { files: [], map: null })],
  ])('counts a topic with %s as %s', (_name, kind, topic) => {
    const preview = previewImport(
      { ...sample(), topics: [sampleTopic()] },
      { ...sample(), topics: [topic] },
    );
    expect(preview.topics).toEqual({ added: 0, updated: 0, kept: 0, [kind]: 1 });
  });

  it('counts the first map of a topic as an update', () => {
    const current = { ...sample(), topics: [sampleTopic(1, { map: null })] };
    expect(previewImport(current, { ...sample(), topics: [sampleTopic()] }).topics).toEqual({
      added: 0,
      updated: 1,
      kept: 0,
    });
  });

  it('counts provider settings as a setting that is kept when some are here', () => {
    const none = { ...sample(), tutor: { provider: null, threads: [] } };
    expect(previewImport(sample(), sample()).settings).toEqual({ added: 0, kept: 2 });
    expect(previewImport(sample(), none).settings).toEqual({ added: 0, kept: 1 });
  });

  it('does not count provider settings that the import leaves out', () => {
    const remote = { provider: 'custom', model: 'm', baseUrl: 'https://example.com/v1' } as const;
    const local = { ...remote, baseUrl: 'http://localhost:8080/v1' };
    const none = { ...sample(), tutor: { provider: null, threads: [] } };
    const settingsWith = (provider: TutorData['provider']) =>
      previewImport(none, { ...sample(), tutor: { provider, threads: [] } }).settings;
    expect(settingsWith(remote)).toEqual({ added: 0, kept: 2 });
    expect(settingsWith(local)).toEqual({ added: 1, kept: 1 });
  });

  const [path, speed] = thread().quizzes[0]?.questions ?? [];
  if (path === undefined || speed === undefined) throw new Error('expected two questions');
  const message = (sentAt: number, text = 'Nowe') =>
    ({ role: 'tutor', request: null, text, sentAt }) as const;

  it.each<[string, 'updated' | 'kept', Partial<TutorThread>]>([
    ['a later pin', 'updated', { topic: { topicId: 'motion', pinnedAt: 111 } }],
    ['a pin at the same time', 'kept', { topic: { topicId: 'energy', pinnedAt: 110 } }],
    ['no pin', 'kept', { topic: null }],
    ['a new message', 'updated', { messages: [message(105)] }],
    ['other text of a message that is here', 'kept', { messages: [message(110)] }],
    ['no messages and quizzes', 'kept', { messages: [], quizzes: [] }],
    ['a new quiz', 'updated', { quizzes: [{ askedAt: 130, questions: [path] }] }],
    ['a new question', 'updated', { quizzes: [{ askedAt: 120, questions: [path, speed, path] }] }],
    [
      'a new answer',
      'updated',
      { quizzes: [{ askedAt: 120, questions: [path, { ...speed, chosenId: 'path' }] }] },
    ],
    [
      'another answer',
      'kept',
      { quizzes: [{ askedAt: 120, questions: [{ ...path, chosenId: 'path' }] }] },
    ],
    [
      'an answer to a different question',
      'kept',
      { quizzes: [{ askedAt: 120, questions: [path, { ...path, chosenId: 'path' }] }] },
    ],
    [
      'an answer to a question with other options',
      'kept',
      {
        quizzes: [
          {
            askedAt: 120,
            questions: [path, { ...speed, optionIds: ['path', 'speed'], chosenId: 'path' }],
          },
        ],
      },
    ],
  ])('counts a thread with %s as %s', (_name, expected, change) => {
    const incoming = { ...sample(), tutor: { provider: null, threads: [thread(change)] } };
    expect(previewImport(sample(), incoming).threads).toEqual({
      added: 0,
      updated: 0,
      kept: 0,
      [expected]: 1,
    });
  });

  it('counts the first pin of a thread as an update', () => {
    const unpinned = { provider: null, threads: [thread({ topic: null })] };
    expect(previewImport({ ...sample(), tutor: unpinned }, sample()).threads).toEqual({
      added: 0,
      updated: 1,
      kept: 0,
    });
  });
});
