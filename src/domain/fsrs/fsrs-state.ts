import { MS_PER_DAY, nextIntervalDays, retrievability } from './forgetting-curve';

export const RATINGS = ['again', 'hard', 'good', 'easy'] as const;
export type Rating = (typeof RATINGS)[number];

/** What FSRS-6 remembers about one card. The next review date follows from it; see `dueAt`. */
export interface FsrsState {
  readonly stability: number;
  readonly difficulty: number;
  /** Epoch milliseconds. */
  readonly reviewedAt: number;
}

export const MIN_STABILITY = 0.001;
export const MAX_STABILITY = 36_500;
export const MIN_DIFFICULTY = 1;
export const MAX_DIFFICULTY = 10;

const DESIRED_RETENTION = 0.9;

// Default parameters of FSRS-6, grouped by what they control. The comments give the published
// indices. Parameter w20 is the decay in forgetting-curve.ts.
/** w0 to w3 */
const FIRST_STABILITY = { again: 0.212, hard: 1.2931, good: 2.3065, easy: 8.2956 };
/** w4 to w7 */
const DIFFICULTY = { first: 6.4133, firstSpread: 0.8334, change: 3.0194, reversion: 0.001 };
/** w8 to w10, w15 and w16 */
const RECALL = { growth: 1.8722, saturation: 0.1666, spacing: 0.796, hard: 0.6014, easy: 1.8729 };
/** w11 to w14 */
const LAPSE = { scale: 1.4835, difficulty: 0.0614, stability: 0.2629, spacing: 1.6483 };
/** w17 to w19 */
const SAME_DAY = { growth: 0.5425, offset: 0.0912, saturation: 0.0658 };

/** Returns the state after a review at `now`. `previous` is null for the first review. */
export function reviewCard(previous: FsrsState | null, rating: Rating, now: number): FsrsState {
  if (previous === null) {
    return {
      stability: FIRST_STABILITY[rating],
      difficulty: clampDifficulty(firstDifficulty(rating)),
      reviewedAt: now,
    };
  }
  // After the clock went backwards the review counts as made right after the previous one.
  const reviewedAt = Math.max(previous.reviewedAt, now);
  const stability = nextStability(previous, rating, reviewedAt);
  return {
    stability: Math.min(Math.max(stability, MIN_STABILITY), MAX_STABILITY),
    difficulty: nextDifficulty(previous.difficulty, rating),
    reviewedAt,
  };
}

/** When recall probability falls to 90%, in epoch milliseconds. */
export function dueAt({ stability, reviewedAt }: FsrsState): number {
  return reviewedAt + nextIntervalDays(stability, DESIRED_RETENTION) * MS_PER_DAY;
}

function nextStability(previous: FsrsState, rating: Rating, now: number): number {
  const { stability, difficulty, reviewedAt } = previous;
  if (now - reviewedAt < MS_PER_DAY) return sameDayStability(stability, rating);
  const forgotten = 1 - retrievability(stability, reviewedAt, now);
  return rating === 'again'
    ? stabilityAfterLapse(stability, difficulty, forgotten)
    : stabilityAfterRecall(stability, difficulty, forgotten, rating);
}

function sameDayStability(stability: number, rating: Rating): number {
  const { growth, offset, saturation } = SAME_DAY;
  const factor = stability ** -saturation * Math.exp(growth * (stepsFromGood(rating) + offset));
  return stability * (rating === 'again' ? factor : Math.max(factor, 1));
}

function stabilityAfterRecall(
  stability: number,
  difficulty: number,
  forgotten: number,
  rating: Rating,
): number {
  const ratingFactor = rating === 'hard' ? RECALL.hard : rating === 'easy' ? RECALL.easy : 1;
  const growth =
    Math.exp(RECALL.growth) *
    (11 - difficulty) *
    stability ** -RECALL.saturation *
    (Math.exp(forgotten * RECALL.spacing) - 1) *
    ratingFactor;
  return stability * (1 + growth);
}

function stabilityAfterLapse(stability: number, difficulty: number, forgotten: number): number {
  const afterLapse =
    LAPSE.scale *
    difficulty ** -LAPSE.difficulty *
    ((stability + 1) ** LAPSE.stability - 1) *
    Math.exp(forgotten * LAPSE.spacing);
  // A lapse always lowers the stability, even when the formula above would raise it.
  return Math.min(afterLapse, stability / Math.exp(SAME_DAY.growth * SAME_DAY.offset));
}

function firstDifficulty(rating: Rating): number {
  const { first, firstSpread } = DIFFICULTY;
  return first - Math.exp(RATINGS.indexOf(rating) * firstSpread) + 1;
}

function nextDifficulty(difficulty: number, rating: Rating): number {
  const { change, reversion } = DIFFICULTY;
  const damping = (10 - difficulty) / 9;
  const changed = difficulty - change * stepsFromGood(rating) * damping;
  return clampDifficulty(reversion * firstDifficulty('easy') + (1 - reversion) * changed);
}

function clampDifficulty(difficulty: number): number {
  return Math.min(Math.max(difficulty, MIN_DIFFICULTY), MAX_DIFFICULTY);
}

function stepsFromGood(rating: Rating): number {
  return RATINGS.indexOf(rating) - RATINGS.indexOf('good');
}
