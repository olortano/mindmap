import { describe, expect, it } from 'vitest';
import { fixedClock } from '../../testing/fixed-clock';
import { dueAt, type FsrsState, type Rating, reviewCard } from './fsrs-state';

const MS_PER_DAY = 86_400_000;
const START = '2026-01-01T00:00:00Z';

const intervalDays = (state: FsrsState) => (dueAt(state) - state.reviewedAt) / MS_PER_DAY;

// Reference values computed with ts-fsrs 6.0.1 (FSRS-6 default parameters). It rounds every
// intermediate result to 8 decimals and this code does not, so long histories differ slightly.
describe('reviewCard', () => {
  it.each<[Rating, number, number]>([
    ['again', 6.4133, 0.212],
    ['hard', 5.11217071, 1.2931],
    ['good', 2.11810397, 2.3065],
    ['easy', 1, 8.2956],
  ])(
    'starts a card rated %s like the reference implementation',
    (rating, difficulty, stability) => {
      const now = fixedClock(START).now();
      const state = reviewCard(null, rating, now);
      expect(state.difficulty).toBeCloseTo(difficulty, 7);
      expect(state.stability).toBeCloseTo(stability, 7);
      expect(state.reviewedAt).toBe(now);
    },
  );

  it('follows the reference implementation through a history of reviews', () => {
    const history: [number, Rating, number, number, number][] = [
      [0, 'good', 2.11810397, 2.3065, 2],
      [3, 'good', 2.11121424, 13.82690327, 14],
      [8, 'easy', 1, 66.71021003, 67],
      [20, 'again', 7.02698957, 3.20940296, 3],
      [0, 'good', 7.01519095, 3.20940296, 3],
      [2, 'hard', 8.00377303, 5.59992642, 6],
      [5, 'good', 7.99099763, 11.84989897, 12],
      [0, 'again', 9.32488296, 3.57554184, 4],
    ];
    const clock = fixedClock(START);
    let state: FsrsState | null = null;
    for (const [days, rating, difficulty, stability, interval] of history) {
      clock.advanceDays(days);
      state = reviewCard(state, rating, clock.now());
      expect(state.difficulty).toBeCloseTo(difficulty, 6);
      expect(state.stability / stability).toBeCloseTo(1, 6);
      expect(intervalDays(state)).toBe(interval);
    }
  });

  it('counts a review within 24 hours as a same-day review', () => {
    const first = reviewCard(null, 'good', 0);
    const atOnce = reviewCard(first, 'again', 0);
    const justBefore = reviewCard(first, 'again', MS_PER_DAY - 1);
    const nextDay = reviewCard(first, 'again', MS_PER_DAY);
    expect(justBefore.stability).toBe(atOnce.stability);
    expect(nextDay.stability).not.toBe(atOnce.stability);
  });

  it('uses fractions of a day', () => {
    const first = reviewCard(null, 'good', 0);
    const stabilities = [1, 1.5, 2].map(
      (days) => reviewCard(first, 'good', days * MS_PER_DAY).stability,
    );
    expect(stabilities).toEqual([...new Set(stabilities)].sort((a, b) => a - b));
  });

  it('does not move the review date back when the clock does', () => {
    const first = reviewCard(null, 'good', 10 * MS_PER_DAY);
    const second = reviewCard(first, 'hard', 3 * MS_PER_DAY);
    expect(second).toEqual(reviewCard(first, 'hard', first.reviewedAt));
    expect(second.reviewedAt).toBe(first.reviewedAt);
  });

  it.each<[Rating, number, number]>([
    ['again', 0.001, 10],
    ['easy', 36_500, 1],
  ])(
    'keeps a card always rated %s within the limits of the model',
    (rating, stability, difficulty) => {
      const clock = fixedClock(START);
      let state = reviewCard(null, rating, clock.now());
      for (let review = 0; review < 200; review += 1) {
        clock.advanceDays(rating === 'again' ? 0 : intervalDays(state));
        state = reviewCard(state, rating, clock.now());
      }
      expect(state.stability).toBe(stability);
      expect(state.difficulty).toBeCloseTo(difficulty, 1);
    },
  );
});
