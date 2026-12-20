import { describe, expect, it } from 'vitest';
import { updateMastery } from './knowledge-tracing';

describe('updateMastery', () => {
  it('matches a hand-computed Bayesian update', () => {
    // correct: 0.45 / (0.45 + 0.10) = 0.81818…, then 15% of the remainder is learned
    expect(updateMastery(0.5, true)).toBeCloseTo(0.845455, 6);
    // wrong: 0.05 / (0.05 + 0.40) = 0.11111…, then 15% of the remainder is learned
    expect(updateMastery(0.5, false)).toBeCloseTo(0.244444, 6);
  });

  it('approaches certainty over a streak of correct answers without passing it', () => {
    let mastery = 0.2;
    for (let answer = 0; answer < 50; answer += 1) {
      const next = updateMastery(mastery, true);
      expect(next).toBeGreaterThanOrEqual(mastery);
      mastery = next;
    }
    expect(mastery).toBeGreaterThan(0.99);
    expect(mastery).toBeLessThanOrEqual(1);
  });

  it('rejects values that are not probabilities', () => {
    expect(() => updateMastery(1.1, true)).toThrow(RangeError);
    expect(() => updateMastery(Number.NaN, true)).toThrow(RangeError);
  });
});
