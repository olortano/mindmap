import { describe, expect, it } from 'vitest';
import { fixedClock } from '../../testing/fixed-clock';
import { dueAt, type Rating, reviewCard } from '../fsrs/fsrs-state';
import { type CardProgress, knowledgeState, progressOf, recordReview } from './card-progress';

const card = { subjectId: 'statistics', cardId: 'topic:hypothesis-testing' };

describe('recordReview', () => {
  it('starts from a mastery of 0.2', () => {
    expect(recordReview(card, null, 'good', 5).mastery).toBeCloseTo(0.6, 10);
    expect(recordReview(card, null, 'again', 5).mastery).toBeCloseTo(0.1757575758, 10);
  });

  it('counts only `again` as a wrong answer', () => {
    const mastery = (rating: 'again' | 'hard' | 'good' | 'easy') =>
      recordReview(card, null, rating, 5).mastery;
    expect(mastery('hard')).toBe(mastery('good'));
    expect(mastery('easy')).toBe(mastery('good'));
    expect(mastery('again')).toBeLessThan(mastery('good'));
  });

  it('continues from the previous progress', () => {
    const first = recordReview(card, null, 'good', 5);
    const second = recordReview(card, first, 'hard', 1000);
    expect(second).toMatchObject({ ...card, reviewCount: 2 });
    expect(second.mastery).toBeGreaterThan(first.mastery);
    expect(second.fsrs).toEqual(reviewCard(first.fsrs, 'hard', 1000));
  });
});

describe('knowledgeState', () => {
  const withMastery = (mastery: number): CardProgress => ({
    ...recordReview(card, null, 'good', 0),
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

it('moves a card from untouched to weak, to mastered and back, with its review dates', () => {
  const clock = fixedClock('2026-01-01T08:00:00Z');
  let progress: CardProgress | null = null;
  expect(knowledgeState(progress)).toBe('untouched');

  const reviews: [Rating, string, string][] = [
    ['good', 'weak', '2026-01-03T08:00:00.000Z'],
    ['good', 'weak', '2026-01-14T08:00:00.000Z'],
    ['good', 'mastered', '2026-03-01T08:00:00.000Z'],
    ['again', 'weak', '2026-03-04T08:00:00.000Z'],
  ];
  for (const [rating, state, due] of reviews) {
    progress = recordReview(card, progress, rating, clock.now());
    expect(knowledgeState(progress)).toBe(state);
    expect(dueAt(progress.fsrs)).toBe(fixedClock(due).now());
    clock.advanceDays((dueAt(progress.fsrs) - clock.now()) / 86_400_000);
  }
});

it('finds the progress of one subject by card', () => {
  const own = recordReview(card, null, 'good', 0);
  const other = recordReview({ ...card, subjectId: 'physics' }, null, 'good', 0);
  expect([...progressOf([other, own], 'statistics')]).toEqual([[card.cardId, own]]);
});
