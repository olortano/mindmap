/** Default forgetting-curve decay of FSRS-6 (parameter w20). */
const DECAY = 0.1542;
/** Scales time so that recall probability is exactly 90% once `stabilityDays` have elapsed. */
const FACTOR = 0.9 ** (-1 / DECAY) - 1;
export const MS_PER_DAY = 86_400_000;

/** Probability of recalling a card at `now`. Timestamps are epoch milliseconds. */
export function retrievability(stabilityDays: number, reviewedAt: number, now: number): number {
  assertPositive(stabilityDays);
  const elapsedDays = Math.max(0, now - reviewedAt) / MS_PER_DAY;
  return (1 + (FACTOR * elapsedDays) / stabilityDays) ** -DECAY;
}

/** Whole days until recall probability falls to `desiredRetention`; never less than one. */
export function nextIntervalDays(stabilityDays: number, desiredRetention: number): number {
  assertPositive(stabilityDays);
  if (!(desiredRetention > 0 && desiredRetention < 1)) {
    throw new RangeError(`desiredRetention must be between 0 and 1, got ${desiredRetention}`);
  }
  const days = (stabilityDays / FACTOR) * (desiredRetention ** (-1 / DECAY) - 1);
  return Math.max(1, Math.round(days));
}

function assertPositive(stabilityDays: number): void {
  if (!(stabilityDays > 0)) {
    throw new RangeError(`stabilityDays must be positive, got ${stabilityDays}`);
  }
}
