import { FSRS6_DEFAULT_WEIGHTS, FSRS6_MODEL_BOUNDS, FSRS6Algorithm } from 'ts-fsrs/models/fsrs-6';

export const RATINGS = ['again', 'hard', 'good', 'easy'] as const;
export type Rating = (typeof RATINGS)[number];

/** What FSRS-6 remembers about one card. The next review date follows from it; see `dueAt`. */
export interface FsrsState {
  readonly stability: number;
  readonly difficulty: number;
  /** Epoch milliseconds. */
  readonly reviewedAt: number;
}

export const {
  sMin: MIN_STABILITY,
  sMax: MAX_STABILITY,
  dMin: MIN_DIFFICULTY,
  dMax: MAX_DIFFICULTY,
} = FSRS6_MODEL_BOUNDS;

const DESIRED_RETENTION = 0.9;
const MS_PER_DAY = 86_400_000;
const GRADES = { again: 1, hard: 2, good: 3, easy: 4 } as const;

// The algorithm class alone: the scheduler of ts-fsrs reads the clock and can add random days.
const algorithm = new FSRS6Algorithm([...FSRS6_DEFAULT_WEIGHTS], true, FSRS6_MODEL_BOUNDS);

/** Returns the state after a review at `now`. `previous` is null for the first review. */
export function reviewCard(previous: FsrsState | null, rating: Rating, now: number): FsrsState {
  // After the clock went backwards the review counts as made right after the previous one.
  const reviewedAt = Math.max(previous?.reviewedAt ?? now, now);
  const days = (reviewedAt - (previous?.reviewedAt ?? now)) / MS_PER_DAY;
  // FSRS-6 treats 0 days as a review on the same day and has its own formula for it.
  const elapsedDays = days < 1 ? 0 : days;
  const { stability, difficulty } = algorithm.next_state(previous, elapsedDays, GRADES[rating]);
  return { stability, difficulty, reviewedAt };
}

/** When recall probability falls to 90%, in epoch milliseconds. */
export function dueAt({ stability, reviewedAt }: FsrsState): number {
  return reviewedAt + algorithm.next_interval(stability, DESIRED_RETENTION) * MS_PER_DAY;
}
