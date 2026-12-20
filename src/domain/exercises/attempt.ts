import { exerciseCardId, topicCardId } from '../cards/cards';
import type { Rating } from '../fsrs/fsrs-state';
import type { Exercise } from '../knowledge/subject';
import { type CardProgress, type ProgressByCard, recordReview } from '../progress/card-progress';
import { type Answer, gradeAnswer, type Outcome } from './answer';
import type { Task } from './task';

/** One graded answer. */
export interface ExerciseAttempt {
  readonly subjectId: string;
  readonly exerciseId: string;
  /** Epoch milliseconds. */
  readonly answeredAt: number;
  readonly variant: number;
  readonly answer: number;
  readonly unit: string;
  readonly outcome: Outcome;
  readonly hintsUsed: number;
  /** The flashcard this answer scheduled. A wrong answer always has one. */
  readonly cardId: string | null;
}

/** An attempt with everything it changes, to be saved together. */
export interface GradedAnswer {
  readonly attempt: ExerciseAttempt;
  readonly topic: CardProgress;
  readonly card: CardProgress | null;
}

interface AnswerInput {
  readonly subjectId: string;
  readonly task: Task;
  readonly answer: Answer;
  readonly hintsUsed: number;
  /** Whether the student already answered with the same numbers. */
  readonly isRetry: boolean;
}

/**
 * Every answer counts as a review of the topic. A wrong one also creates the flashcard of the
 * exercise, and from then on every answer reviews that card too.
 */
export function recordAnswer(
  { subjectId, task, answer, hintsUsed, isRetry }: AnswerInput,
  progress: ProgressByCard,
  now: number,
): GradedAnswer {
  const { exercise, variant } = task;
  const outcome = gradeAnswer(task, answer);
  const rating = ratingOf(outcome, hintsUsed > 0 || isRetry);
  const review = (cardId: string) =>
    recordReview({ subjectId, cardId }, progress.get(cardId) ?? null, rating, now);

  const cardId = exerciseCardId(exercise.id);
  const hasCard = outcome !== 'correct' || progress.has(cardId);
  return {
    attempt: {
      subjectId,
      exerciseId: exercise.id,
      answeredAt: now,
      variant,
      answer: answer.value,
      unit: answer.unit,
      outcome,
      hintsUsed,
      cardId: hasCard ? cardId : null,
    },
    topic: review(topicCardId(exercise.topicId)),
    card: hasCard ? review(cardId) : null,
  };
}

function ratingOf(outcome: Outcome, hadHelp: boolean): Rating {
  if (outcome !== 'correct') return 'again';
  return hadHelp ? 'hard' : 'good';
}

/** The first numbers the student has not answered yet. */
export function startingVariant(attempts: readonly ExerciseAttempt[], exerciseId: string): number {
  const used = attempts.filter((attempt) => attempt.exerciseId === exerciseId);
  return used.reduce((highest, { variant }) => Math.max(highest, variant), 0) + 1;
}

/** The first exercise without a correct answer, or the first one when all are solved. */
export function startingExercise(
  exercises: readonly Exercise[],
  attempts: readonly ExerciseAttempt[],
): Exercise | null {
  const solved = new Set(
    attempts.filter(({ outcome }) => outcome === 'correct').map(({ exerciseId }) => exerciseId),
  );
  return exercises.find(({ id }) => !solved.has(id)) ?? exercises[0] ?? null;
}
