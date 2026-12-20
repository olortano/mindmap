import { expect, it } from 'vitest';
import { cardsOf } from '../domain/cards/cards';
import type { Rating } from '../domain/fsrs/fsrs-state';
import { type CardProgress, recordReview } from '../domain/progress/card-progress';
import { parseSnapshot, serializeSnapshot } from '../domain/snapshot/snapshot';
import { starterSubjects } from '../kb/starter-subjects';
import { saveProgress } from '../storage/progress';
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

  const snapshot = await readSnapshot(original, clock.now());
  expect(snapshot.subjects).toHaveLength(2);
  expect(snapshot.progress).toHaveLength(cards.length + 3);

  const parsed = parseSnapshot(serializeSnapshot(snapshot));
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  const restored = inMemoryDatabase();
  await importSnapshot(restored, parsed.snapshot);
  expect(await readSnapshot(restored, clock.now())).toEqual(snapshot);
});
