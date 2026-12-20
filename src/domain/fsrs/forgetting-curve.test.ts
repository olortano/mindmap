import { describe, expect, it } from 'vitest';
import { fixedClock } from '../../testing/fixed-clock';
import { nextIntervalDays, retrievability } from './forgetting-curve';

describe('retrievability', () => {
  // Reference values computed with ts-fsrs 6.0.1 (FSRS-6 default parameters, stability 10).
  it.each([
    [0, 1],
    [10, 0.9],
    [30, 0.8093881],
    [100, 0.69282664],
  ])('after %i days matches the reference implementation', (days, expected) => {
    const clock = fixedClock('2026-01-01T00:00:00Z');
    const reviewedAt = clock.now();
    clock.advanceDays(days);
    expect(retrievability(10, reviewedAt, clock.now())).toBeCloseTo(expected, 7);
  });

  it('treats a review dated after `now` as just reviewed', () => {
    expect(retrievability(10, 1000, 0)).toBe(1);
  });

  it('rejects a stability that is not positive', () => {
    expect(() => retrievability(0, 0, 0)).toThrow(RangeError);
  });
});

describe('nextIntervalDays', () => {
  it('equals the stability at 90% desired retention', () => {
    expect(nextIntervalDays(10, 0.9)).toBe(10);
  });

  it('schedules the review when recall drops to the desired retention', () => {
    const days = nextIntervalDays(100, 0.8);
    expect(retrievability(100, 0, days * 86_400_000)).toBeCloseTo(0.8, 3);
  });

  it('waits at least one day', () => {
    expect(nextIntervalDays(0.01, 0.99)).toBe(1);
  });

  it('rejects a retention outside 0 to 1', () => {
    expect(() => nextIntervalDays(10, 1)).toThrow(RangeError);
  });
});
