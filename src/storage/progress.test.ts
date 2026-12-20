import { describe, expect, it } from 'vitest';
import type { CardProgress } from '../domain/progress/card-progress';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { readProgress, saveProgress } from './progress';

const progress: CardProgress = {
  subjectId: 'physics',
  cardId: 'topic:motion',
  mastery: 0.1 + 0.2,
  reviewCount: 1,
  fsrs: { stability: 2.3065, difficulty: 2.118103970459015, reviewedAt: 1_767_225_600_123 },
};

it('keeps the latest progress of each card', async () => {
  const database = inMemoryDatabase();
  const other = { ...progress, subjectId: 'chemistry' };
  await saveProgress(database, progress);
  await saveProgress(database, other);
  // Same timestamp on purpose: two quick answers, or a clock that went backwards.
  const latest = { ...progress, reviewCount: 2, mastery: 1 };
  await saveProgress(database, latest);
  expect(await readProgress(database)).toEqual([other, latest]);
});

describe('the schema', () => {
  const { fsrs } = progress;
  it.each<[string, CardProgress]>([
    ['mastery below 0', { ...progress, mastery: -0.1 }],
    ['mastery above 1', { ...progress, mastery: 1.1 }],
    ['a review count of 0', { ...progress, reviewCount: 0 }],
    ['a fractional review count', { ...progress, reviewCount: 1.5 }],
    ['a stability of 0', { ...progress, fsrs: { ...fsrs, stability: 0 } }],
    ['a difficulty below 1', { ...progress, fsrs: { ...fsrs, difficulty: 0.9 } }],
    ['a difficulty above 10', { ...progress, fsrs: { ...fsrs, difficulty: 10.1 } }],
    ['a fractional review date', { ...progress, fsrs: { ...fsrs, reviewedAt: 0.5 } }],
  ])('refuses %s', async (_name, row) => {
    const database = inMemoryDatabase();
    await expect(saveProgress(database, row)).rejects.toThrow(
      /constraint failed|cannot store REAL/,
    );
    expect(await readProgress(database)).toEqual([]);
  });
});

it('keeps progress saved per topic before cards existed', async () => {
  const database = inMemoryDatabase({
    '0002_study.sql': `INSERT INTO topic_progress VALUES
      ('physics', 'motion', 0.30000000000000004, 1, 2.3065, 2.118103970459015, 1767225600123),
      ('physics', 'dropped-topic', 1, 7, 36500, 10, 0)`,
  });
  expect(await readProgress(database)).toEqual([
    {
      subjectId: 'physics',
      cardId: 'topic:dropped-topic',
      mastery: 1,
      reviewCount: 7,
      fsrs: { stability: 36_500, difficulty: 10, reviewedAt: 0 },
    },
    progress,
  ]);
  await expect(database.select('SELECT * FROM topic_progress')).rejects.toThrow('no such table');
});
