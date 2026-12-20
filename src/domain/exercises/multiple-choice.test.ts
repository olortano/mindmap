import { describe, expect, it } from 'vitest';
import { seededRandom } from '../../testing/seeded-random';
import { isCorrect, shuffleOptions } from './multiple-choice';

const exercise = {
  prompt: 'Which organelle produces most ATP?',
  options: ['Ribosome', 'Mitochondrion', 'Nucleus', 'Vacuole'],
  correctIndex: 1,
};

describe('shuffleOptions', () => {
  it('replays the same order for the same seed', () => {
    expect(shuffleOptions(exercise, seededRandom(7))).toEqual(
      shuffleOptions(exercise, seededRandom(7)),
    );
  });

  it('keeps every option and tracks the correct one', () => {
    for (let seed = 0; seed < 100; seed += 1) {
      const shuffled = shuffleOptions(exercise, seededRandom(seed));
      expect([...shuffled.options].sort()).toEqual([...exercise.options].sort());
      expect(shuffled.options[shuffled.correctIndex]).toBe('Mitochondrion');
    }
  });

  it('puts the correct option in every position about equally often', () => {
    const random = seededRandom(1);
    const counts = [0, 0, 0, 0];
    for (let round = 0; round < 4000; round += 1) {
      const { correctIndex } = shuffleOptions(exercise, random);
      counts[correctIndex] = (counts[correctIndex] ?? 0) + 1;
    }
    for (const count of counts) {
      expect(count).toBeGreaterThan(900);
      expect(count).toBeLessThan(1100);
    }
  });
});

describe('isCorrect', () => {
  it('accepts only the correct option', () => {
    expect(isCorrect(exercise, 1)).toBe(true);
    expect(isCorrect(exercise, 0)).toBe(false);
  });
});
