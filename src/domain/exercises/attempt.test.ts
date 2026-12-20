import { describe, expect, it } from 'vitest';
import { fixedClock } from '../../testing/fixed-clock';
import { exerciseWith } from '../../testing/sample-subject';
import { dueAt } from '../fsrs/fsrs-state';
import { type CardProgress, type ProgressByCard, recordReview } from '../progress/card-progress';
import { type ExerciseAttempt, recordAnswer, startingExercise, startingVariant } from './attempt';
import { drawTask } from './task';

const NOW = fixedClock('2026-01-05T12:00:00Z').now();
const DAY = 86_400_000;

const exercise = exerciseWith('a / b', { a: 30, b: 2 });
const nothing: ProgressByCard = new Map();
const progressWith = (...items: CardProgress[]): ProgressByCard =>
  new Map(items.map((item) => [item.cardId, item]));

function answer(
  value: number,
  { progress = nothing, hintsUsed = 0, isRetry = false, now = NOW, unit = '' } = {},
) {
  const task = drawTask(exercise, 4);
  if (task === null) throw new Error('expected a task');
  return recordAnswer(
    { subjectId: 'physics', task, answer: { value, unit }, hintsUsed, isRetry },
    progress,
    now,
  );
}

describe('recordAnswer', () => {
  it('lowers the topic and schedules a flashcard after a wrong answer', () => {
    const { attempt, topic, card } = answer(14, { hintsUsed: 1 });
    expect(attempt).toEqual({
      subjectId: 'physics',
      exerciseId: 'fixed-numbers',
      answeredAt: NOW,
      variant: 4,
      answer: 14,
      unit: '',
      outcome: 'wrong-value',
      hintsUsed: 1,
      cardId: 'exercise:fixed-numbers',
    });
    // 0.2 known: 0.02 / (0.02 + 0.64) = 0.0303…, then 15% of the remainder is learned.
    expect(topic).toMatchObject({ cardId: 'topic:motion', reviewCount: 1 });
    expect(topic.mastery).toBeCloseTo(0.1757575758, 10);
    expect(card).toMatchObject({ cardId: 'exercise:fixed-numbers', reviewCount: 1 });
    expect(dueAt(card?.fsrs ?? topic.fsrs)).toBe(NOW + DAY);
  });

  it('treats a wrong unit like a wrong result', () => {
    const { attempt, card } = answer(15, { unit: 'kg' });
    expect(attempt).toMatchObject({ outcome: 'wrong-unit', cardId: 'exercise:fixed-numbers' });
    expect(card).not.toBeNull();
  });

  it('raises the topic and creates no flashcard after a correct answer', () => {
    const { attempt, topic, card } = answer(15);
    expect(attempt).toMatchObject({ outcome: 'correct', cardId: null });
    // 0.2 known: 0.18 / (0.18 + 0.16) = 0.5294…, then 15% of the remainder is learned.
    expect(topic.mastery).toBeCloseTo(0.6, 10);
    expect(card).toBeNull();
  });

  it('reviews the flashcard with every answer once it exists', () => {
    const wrong = answer(14);
    if (wrong.card === null) throw new Error('expected a flashcard');
    const progress = progressWith(wrong.topic, wrong.card);
    const right = answer(15, { progress, now: NOW + 3 * DAY });
    expect(right.attempt.cardId).toBe('exercise:fixed-numbers');
    expect(right.topic.reviewCount).toBe(2);
    expect(right.card?.reviewCount).toBe(2);
    expect(dueAt(right.card?.fsrs ?? wrong.card.fsrs)).toBeGreaterThan(NOW + 4 * DAY);
  });

  it('counts help and a second try with the same numbers as harder', () => {
    const dueAfter = (help: Parameters<typeof answer>[1]) => dueAt(answer(15, help).topic.fsrs);
    expect(dueAfter({ hintsUsed: 1 })).toBeLessThan(dueAfter({}));
    expect(dueAfter({ isRetry: true })).toBe(dueAfter({ hintsUsed: 1 }));
  });

  it('gives the same result for the same input', () => {
    const previous = recordReview(
      { subjectId: 'physics', cardId: 'topic:motion' },
      null,
      'good',
      5,
    );
    const progress = progressWith(previous);
    expect(answer(14, { progress })).toEqual(answer(14, { progress }));
  });
});

describe('where practice starts', () => {
  const attempt = (
    exerciseId: string,
    variant: number,
    outcome: ExerciseAttempt['outcome'] = 'wrong-value',
  ) => ({ ...answer(14).attempt, exerciseId, variant, outcome });
  const exercises = ['one', 'two', 'three'].map((id) => ({ ...exercise, id }));
  const startAfter = (...attempts: ExerciseAttempt[]) => startingExercise(exercises, attempts)?.id;

  it('continues with the first numbers that were not used', () => {
    expect(startingVariant([], 'one')).toBe(1);
    const attempts = [attempt('one', 3), attempt('one', 1), attempt('two', 8)];
    expect(startingVariant(attempts, 'one')).toBe(4);
  });

  it('picks the first exercise that was never solved', () => {
    expect(startAfter()).toBe('one');
    expect(startAfter(attempt('one', 1))).toBe('one');
    expect(startAfter(attempt('one', 1, 'correct'), attempt('two', 1))).toBe('two');
    expect(startAfter(...exercises.map(({ id }) => attempt(id, 1, 'correct')))).toBe('one');
    expect(startingExercise([], [])).toBeNull();
  });
});
