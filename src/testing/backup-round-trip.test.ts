import { expect, it } from 'vitest';
import { civilDate, clockTime } from '../domain/calendar/civil-date';
import { cardsOf } from '../domain/cards/cards';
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
import { parseSnapshot, serializeSnapshot } from '../domain/snapshot/snapshot';
import { starterSubjects } from '../kb/starter-subjects';
import { saveGradedAnswer } from '../storage/attempts';
import { saveOrganizerChange } from '../storage/organizer';
import { readProgress, saveProgress } from '../storage/progress';
import { saveSetting } from '../storage/settings';
import { importSnapshot, readSnapshot } from '../storage/snapshot';
import { saveStarterSubjects } from '../storage/subjects';
import { fixedClock } from './fixed-clock';
import { inMemoryDatabase } from './in-memory-database';
import { seededRandom } from './seeded-random';

// Lives here because it joins src/kb/ and src/storage/, which may not import each other.
it('restores a full database from its own export', async () => {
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
    cardsOf(subject).map((card) => [subject.id, card.id] as const),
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

  const snapshot = await readSnapshot(original, clock.now());
  expect(snapshot.subjects).toHaveLength(2);
  expect(snapshot.progress).toHaveLength(cards.length + 3 + exercises.length);
  expect(snapshot.attempts).toHaveLength(4 * exercises.length);
  expect(snapshot.organizer).toEqual({
    entries: [deadlineEntry, examEntry],
    checks: [
      { day: friday, taskId: 'entry:c41d7e90-15ab-4f32-8b6e-97f0a2d35e18' },
      { day: friday, taskId: 'topic:statistics/hypothesis-testing' },
    ],
  });

  const parsed = parseSnapshot(serializeSnapshot(snapshot));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  const restored = inMemoryDatabase();
  await importSnapshot(restored, parsed.snapshot);
  expect(await readSnapshot(restored, clock.now())).toEqual(snapshot);
});
