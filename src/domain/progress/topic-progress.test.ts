import { describe, expect, it } from 'vitest';
import { reviewCard } from '../fsrs/fsrs-state';
import { knowledgeState, recordReview, type TopicProgress } from './topic-progress';

const topic = { subjectId: 'statistics', topicId: 'hypothesis-testing' };

describe('recordReview', () => {
  it('starts from a mastery of 0.2', () => {
    // Bayes with slip 0.1 and guess 0.2, then 15% learning: 0.18 / 0.34 and 0.02 / 0.66.
    expect(recordReview(topic, null, 'good', 5).mastery).toBeCloseTo(0.6, 10);
    expect(recordReview(topic, null, 'again', 5).mastery).toBeCloseTo(0.1757575758, 10);
  });

  it('counts only `again` as a wrong answer', () => {
    const mastery = (rating: 'again' | 'hard' | 'good' | 'easy') =>
      recordReview(topic, null, rating, 5).mastery;
    expect(mastery('hard')).toBe(mastery('good'));
    expect(mastery('easy')).toBe(mastery('good'));
    expect(mastery('again')).toBeLessThan(mastery('good'));
  });

  it('continues from the previous progress', () => {
    const first = recordReview(topic, null, 'good', 5);
    const second = recordReview(topic, first, 'hard', 1000);
    expect(second).toMatchObject({ ...topic, reviewCount: 2 });
    expect(second.mastery).toBeGreaterThan(first.mastery);
    expect(second.fsrs).toEqual(reviewCard(first.fsrs, 'hard', 1000));
  });
});

describe('knowledgeState', () => {
  const withMastery = (mastery: number): TopicProgress => ({
    ...recordReview(topic, null, 'good', 0),
    mastery,
  });

  it.each([
    ['untouched', null],
    ['weak', withMastery(0)],
    ['weak', withMastery(0.9499)],
    ['mastered', withMastery(0.95)],
  ])('is %s', (expected, progress) => {
    expect(knowledgeState(progress)).toBe(expected);
  });
});
