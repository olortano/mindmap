import { describe, expect, it } from 'vitest';
import type { TopicProgress } from '../domain/progress/topic-progress';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { readProgress, saveProgress } from './progress';

const progress: TopicProgress = {
  subjectId: 'physics',
  topicId: 'motion',
  mastery: 0.1 + 0.2,
  reviewCount: 1,
  fsrs: { stability: 2.3065, difficulty: 2.118103970459015, reviewedAt: 1_767_225_600_123 },
};

it('keeps the latest progress of each topic', async () => {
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
  it.each<[string, TopicProgress]>([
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
