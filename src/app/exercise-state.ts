import {
  type ExerciseAttempt,
  startingExercise,
  startingVariant,
} from '../domain/exercises/attempt';
import { drawTask, type Hint, hintsOf } from '../domain/exercises/task';
import type { Exercise, Subject, Topic } from '../domain/knowledge/subject';

export interface ExerciseState {
  readonly exercise: Exercise;
  readonly variant: number;
  readonly hintsShown: number;
  readonly isSolutionShown: boolean;
  /** The last saved answer to these numbers. */
  readonly attempt: ExerciseAttempt | null;
  readonly input: ExerciseInput;
}

/** `invalid` is text that is not a number. `failed` is an answer that could not be saved. */
export type ExerciseInput = 'ready' | 'invalid' | 'saving' | 'failed';

export type ExerciseAction =
  | { readonly type: 'input'; readonly input: ExerciseInput }
  | { readonly type: 'hint' }
  | { readonly type: 'solution' }
  | { readonly type: 'new-numbers' }
  | { readonly type: 'step'; readonly step: 'previous' | 'next' };

/** Null when the subject has no exercises. `attempts` are those of the subject. */
export function startExercises(
  { exercises }: Subject,
  attempts: readonly ExerciseAttempt[],
): ExerciseState | null {
  const exercise = startingExercise(exercises, attempts);
  return exercise && startExercise(exercise, startingVariant(attempts, exercise.id));
}

function startExercise(exercise: Exercise, variant: number): ExerciseState {
  return {
    exercise,
    variant,
    hintsShown: 0,
    isSolutionShown: false,
    attempt: null,
    input: 'ready',
  };
}

export function updateExercise(
  state: ExerciseState,
  action: ExerciseAction,
  subject: Subject,
  attempts: readonly ExerciseAttempt[],
): ExerciseState {
  if (action.type === 'input') return { ...state, input: action.input };
  if (state.input === 'saving') return state;
  switch (action.type) {
    case 'hint':
      return hasMoreHints(state, subject) ? { ...state, hintsShown: state.hintsShown + 1 } : state;
    case 'solution':
      return state.attempt === null ? state : { ...state, isSolutionShown: true };
    case 'new-numbers':
      return startExercise(state.exercise, state.variant + 1);
    case 'step': {
      const { position } = exercisePosition(state, subject);
      const next = subject.exercises[position - 1 + (action.step === 'next' ? 1 : -1)];
      return next === undefined ? state : startExercise(next, startingVariant(attempts, next.id));
    }
  }
}

export function withAttempt(state: ExerciseState, attempt: ExerciseAttempt): ExerciseState {
  return { ...state, attempt, input: 'ready' };
}

/** These numbers take no more answers, because the student solved them or saw the solution. */
export function isClosed({ attempt, isSolutionShown }: ExerciseState): boolean {
  return isSolutionShown || attempt?.outcome === 'correct';
}

/** Empty when these numbers have no solution to hint at. */
export function exerciseHints(
  { exercise, variant }: ExerciseState,
  subject: Subject,
): readonly Hint[] {
  return drawTask(exercise, variant) === null ? [] : hintsOf(topicOf(exercise, subject));
}

export function hasMoreHints(state: ExerciseState, subject: Subject): boolean {
  return !isClosed(state) && state.hintsShown < exerciseHints(state, subject).length;
}

function topicOf({ topicId }: Exercise, { topics }: Subject): Topic | null {
  return topics.find(({ id }) => id === topicId) ?? null;
}

export function exercisePosition(
  { exercise }: ExerciseState,
  { exercises }: Subject,
): { readonly position: number; readonly total: number } {
  return { position: exercises.indexOf(exercise) + 1, total: exercises.length };
}
