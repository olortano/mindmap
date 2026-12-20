import { describe, expect, it } from 'vitest';
import { priorityOf, RISK_SEGMENTS, riskOf, urgencyOf } from './risk';

it.each([
  [0, 1],
  [7, 0.5],
  [21, 0.25],
  [63, 0.1],
  [-3, 1],
])('is %d days ahead with an urgency of %d', (daysLeft, urgency) => {
  expect(urgencyOf(daysLeft)).toBeCloseTo(urgency, 12);
});

it('multiplies urgency, grade weight and need', () => {
  expect(priorityOf({ daysLeft: 0, weight: 100, need: 1 })).toBe(1);
  expect(priorityOf({ daysLeft: 7, weight: 60, need: 0.5 })).toBeCloseTo(0.15, 12);
  expect(priorityOf({ daysLeft: 21, weight: 40, need: 0.2 })).toBeCloseTo(0.02, 12);
  expect(priorityOf({ daysLeft: 0, weight: 100, need: 0 })).toBe(0);
});

describe('riskOf', () => {
  it.each([
    [5, 0.38, 'high'],
    [9, 0.61, 'medium'],
    [22, 0.84, 'low'],
  ])('%d days ahead with a mastery of %d is %s', (daysLeft, mastery, tier) => {
    expect(riskOf({ daysLeft, need: 1 - mastery }).tier).toBe(tier);
  });

  it.each([
    [0, 1, 'low'],
    [1 / 64, 1, 'low'],
    [1 / 64 + 1e-9, 2, 'low'],
    [4 / 64, 2, 'low'],
    [4 / 64 + 1e-9, 3, 'medium'],
    [9 / 64, 3, 'medium'],
    [16 / 64, 4, 'medium'],
    [16 / 64 + 1e-9, 5, 'high'],
    [25 / 64, 5, 'high'],
    [36 / 64, 6, 'high'],
    [49 / 64, 7, 'high'],
    [49 / 64 + 1e-9, 8, 'high'],
    [1, 8, 'high'],
  ])('a need of %d on the day fills %d segments: %s', (need, segments, tier) => {
    expect(riskOf({ daysLeft: 0, need })).toEqual({ tier, segments });
  });

  it('grows as the day comes closer and shrinks as mastery grows', () => {
    const byDay = [60, 30, 14, 7, 1, 0].map((daysLeft) => riskOf({ daysLeft, need: 0.8 }).segments);
    expect(byDay).toEqual([3, 4, 5, 6, 7, 8]);
    const byNeed = [1, 0.7, 0.5, 0.3, 0.1, 0].map((need) => riskOf({ daysLeft: 7, need }).segments);
    expect(byNeed).toEqual([6, 5, 4, 4, 2, 1]);
  });

  it('is not high on the day for a student who is well prepared', () => {
    expect(riskOf({ daysLeft: 0, need: 0.05 })).toEqual({ tier: 'low', segments: 2 });
    expect(riskOf({ daysLeft: 0, need: 0.2 }).tier).toBe('medium');
  });

  it('never leaves the bar', () => {
    expect(riskOf({ daysLeft: -5, need: 1 }).segments).toBe(RISK_SEGMENTS);
    expect(riskOf({ daysLeft: 100_000, need: 1 }).segments).toBe(1);
  });
});
