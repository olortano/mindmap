import { beforeEach, describe, expect, it } from 'vitest';
import type { ExerciseAttempt, GradedAnswer } from '../domain/exercises/attempt';
import type { CardProgress } from '../domain/progress/card-progress';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { importAttempt, readAttempts, saveGradedAnswer } from './attempts';
import type { LocalDatabase } from './database';
import { readProgress, saveProgress } from './progress';

const NOW = 1_767_225_600_123;

const review = (cardId: string, change: Partial<CardProgress> = {}): CardProgress => ({
  subjectId: 'physics',
  cardId,
  mastery: 0.1 + 0.2,
  reviewCount: 1,
  fsrs: { stability: 2.3065, difficulty: 2.118103970459015, reviewedAt: NOW },
  ...change,
});

const attempt = (change: Partial<ExerciseAttempt> = {}): ExerciseAttempt => ({
  subjectId: 'physics',
  exerciseId: 'average-speed',
  answeredAt: NOW,
  variant: 3,
  answer: 1.1 * 3,
  unit: 'm/s',
  outcome: 'wrong-value',
  hintsUsed: 2,
  cardId: 'exercise:average-speed',
  ...change,
});

const topic = review('topic:motion');
const card = review('exercise:average-speed', { mastery: 1 / 3 });
const wrong: GradedAnswer = { attempt: attempt(), topic, card };
const correct: GradedAnswer = {
  attempt: attempt({ outcome: 'correct', cardId: null }),
  topic,
  card: null,
};

let database: LocalDatabase;
beforeEach(() => {
  database = inMemoryDatabase();
});

const stored = async () => ({
  attempts: await readAttempts(database),
  progress: await readProgress(database),
});

describe('saveGradedAnswer', () => {
  it('saves a wrong answer with the topic and the flashcard, every digit included', async () => {
    await saveGradedAnswer(database, wrong);
    expect(await stored()).toEqual({ attempts: [wrong.attempt], progress: [card, topic] });
  });

  it('hides an API key pasted as the unit', async () => {
    const pasted = attempt({ unit: 'sk-proj-a1b2c3d4e5f6g7h8i9' });
    await saveGradedAnswer(database, { ...wrong, attempt: pasted });
    await importAttempt(database, { ...pasted, answeredAt: NOW + 1 });
    const { attempts } = await stored();
    expect(attempts.map(({ unit }) => unit)).toEqual(['[REDACTED]', '[REDACTED]']);
  });

  it('saves a correct answer with the topic only', async () => {
    await saveGradedAnswer(database, correct);
    expect(await stored()).toEqual({ attempts: [correct.attempt], progress: [topic] });
  });

  it('replaces earlier progress and leaves other cards alone', async () => {
    const other = review('topic:energy');
    for (const progress of [other, topic, card]) await saveProgress(database, progress);
    const next: GradedAnswer = {
      attempt: attempt({ outcome: 'correct' }),
      topic: { ...topic, mastery: 0.75, reviewCount: 2 },
      card: { ...card, mastery: 0.5, reviewCount: 2 },
    };
    await saveGradedAnswer(database, next);
    expect(await stored()).toEqual({
      attempts: [next.attempt],
      progress: [next.card, other, next.topic],
    });
  });

  it.each<[string, GradedAnswer]>([
    ['the topic', { ...wrong, topic: { ...topic, mastery: 2 } }],
    ['the flashcard', { ...wrong, card: { ...card, reviewCount: 0 } }],
    ['the attempt', { ...wrong, attempt: attempt({ variant: 0 }) }],
    ['a wrong answer without a flashcard', { ...wrong, card: null }],
  ])('keeps nothing when SQLite refuses %s', async (_name, graded) => {
    await saveProgress(database, review('topic:motion', { reviewCount: 7 }));
    const before = await stored();
    await expect(saveGradedAnswer(database, graded)).rejects.toThrow('constraint failed');
    expect(await stored()).toEqual(before);
  });

  it('counts an answer once when it is saved twice', async () => {
    await saveGradedAnswer(database, wrong);
    const before = await stored();
    const again = { ...wrong, topic: { ...topic, reviewCount: 2 } };
    await expect(saveGradedAnswer(database, again)).rejects.toThrow('UNIQUE constraint failed');
    expect(await stored()).toEqual(before);
  });
});

describe('importAttempt', () => {
  it('adds a new answer and keeps one that is already here', async () => {
    await saveGradedAnswer(database, wrong);
    await importAttempt(database, attempt({ answer: 99 }));
    const later = attempt({ answeredAt: NOW + 1, outcome: 'correct', cardId: null });
    await importAttempt(database, later);
    expect((await stored()).attempts).toEqual([wrong.attempt, later]);
  });

  it('refuses an answer whose flashcard is not here', async () => {
    await expect(importAttempt(database, attempt())).rejects.toThrow('FOREIGN KEY');
  });

  it.each<[string, Partial<ExerciseAttempt>]>([
    ['an unknown outcome', { outcome: 'maybe' as ExerciseAttempt['outcome'] }],
    ['a negative hint count', { hintsUsed: -1 }],
    ['a fractional variant', { variant: 1.5 }],
    ['a negative date', { answeredAt: -1 }],
  ])('refuses %s', async (_name, change) => {
    await saveProgress(database, card);
    await expect(importAttempt(database, attempt(change))).rejects.toThrow(
      /constraint failed|cannot store REAL/,
    );
  });
});
