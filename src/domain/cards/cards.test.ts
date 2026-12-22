import { describe, expect, it } from 'vitest';
import { fixedClock } from '../../testing/fixed-clock';
import { sampleStudySet, studySubject } from '../../testing/sample-study-set';
import { sampleSubject, subjectWithTree } from '../../testing/sample-subject';
import { dueAt, type Rating } from '../fsrs/fsrs-state';
import { branchOf, outlineOf } from '../knowledge/outline';
import { type CardProgress, progressOf, recordReview } from '../progress/card-progress';
import {
  cardIdOfNode,
  cardsOf,
  NEW_CARDS_PER_SESSION,
  nodeStates,
  reviewCardsOf,
  reviewQueue,
} from './cards';

const subject = studySubject(
  subjectWithTree([
    ['root', null],
    ['motion', 'root', 'motion'],
    ['path', 'motion'],
    ['time', 'motion'],
    ['motion-again', 'root', 'motion'],
  ]),
);

const review = (cardId: string, ratings: readonly Rating[], now = 0) =>
  ratings.reduce<CardProgress | null>(
    (previous, rating) => recordReview({ subjectId: 'physics', cardId }, previous, rating, now),
    null,
  );
const progressWith = (...items: (CardProgress | null)[]) =>
  progressOf(
    items.filter((item) => item !== null),
    'physics',
  );

describe('cardsOf', () => {
  it('gives one card per topic, then nodes and terms, in reading order', () => {
    const ids = cardsOf(subject).map(({ id }) => id);
    expect(ids).toEqual(['topic:motion', 'node:path', 'node:time', 'term:speed']);
  });

  it('starts with the flashcards, so that they are among the few new cards of a session', () => {
    const { flashcards } = sampleStudySet();
    const own = studySubject(subject, flashcards);
    const ids = cardsOf(own).map(({ id }) => id);
    expect(ids).toEqual(['flashcard:c1', 'flashcard:a2', ...cardsOf(subject).map(({ id }) => id)]);
    const many = flashcards.flatMap((card) =>
      Array.from({ length: 6 }, (_, index) => ({ ...card, id: `${card.id}-${index}` })),
    );
    const queue = reviewQueue(cardsOf(studySubject(subject, many)), new Map(), 0);
    expect(queue.every(({ kind }) => kind === 'flashcard')).toBe(true);
  });

  it('gives a node card its parent and all the siblings', () => {
    const card = cardsOf(subject).find(({ id }) => id === 'node:time');
    if (card?.kind !== 'node') throw new Error('expected a node card');
    expect(card.parent.id).toBe('motion');
    expect(card.siblings.map(({ id }) => id)).toEqual(['path', 'time']);
  });

  it('gives a root a card only when it has a topic', () => {
    const [root] = sampleSubject().mindMap.nodes;
    if (root === undefined) throw new Error('expected a root');
    expect(cardIdOfNode(root)).toBeNull();
    expect(cardIdOfNode({ ...root, topicId: 'motion' })).toBe('topic:motion');
  });
});

it('reviews an exercise only after it has a flashcard, and never counts it as a card to learn', () => {
  const ids = (...items: (CardProgress | null)[]) =>
    reviewCardsOf(subject, progressWith(...items)).map(({ id }) => id);
  expect(ids()).toEqual(cardsOf(subject).map(({ id }) => id));
  expect(ids(review('exercise:average-speed', ['again']))).toEqual([
    ...ids(),
    'exercise:average-speed',
  ]);
  expect(ids(review('exercise:dropped-from-the-kb', ['again']))).toEqual(ids());
});

describe('nodeStates', () => {
  const outline = outlineOf(subject);
  const mastered: Rating[] = ['good', 'good', 'good', 'good'];
  const statesWith = (...items: (CardProgress | null)[]) =>
    Object.fromEntries(nodeStates(outline, progressWith(...items)));

  it('shares the state of a topic between its nodes and sums up in the root', () => {
    expect(statesWith()).toEqual({
      root: 'untouched',
      motion: 'untouched',
      path: 'untouched',
      time: 'untouched',
      'motion-again': 'untouched',
    });
    expect(statesWith(review('topic:motion', mastered), review('node:path', ['again']))).toEqual({
      root: 'weak',
      motion: 'mastered',
      path: 'weak',
      time: 'untouched',
      'motion-again': 'mastered',
    });
    const all = ['topic:motion', 'node:path', 'node:time'].map((id) => review(id, mastered));
    expect(statesWith(...all).root).toBe('mastered');
  });

  it('shows the own state of the node a branch starts with', () => {
    const progress = progressWith(review('node:path', mastered));
    expect(nodeStates(branchOf(outline, 'motion'), progress).get('motion')).toBe('untouched');
  });
});

describe('reviewQueue', () => {
  const cards = cardsOf(subject);
  const idsAt = (now: number, ...items: (CardProgress | null)[]) =>
    reviewQueue(cards, progressWith(...items), now).map(({ id }) => id);

  it('puts the most overdue card first and cards never reviewed last', () => {
    const clock = fixedClock('2026-01-01T00:00:00Z');
    const start = clock.now();
    clock.advanceDays(60);
    const queue = idsAt(
      clock.now(),
      review('topic:motion', ['easy'], start),
      review('node:path', ['good'], start),
      review('term:speed', ['good'], start),
    );
    expect(queue).toEqual(['node:path', 'term:speed', 'topic:motion', 'node:time']);
  });

  it('takes a card in from the moment it is due', () => {
    const reviewed = review('topic:motion', ['good']);
    if (reviewed === null) throw new Error('expected progress');
    const due = dueAt(reviewed.fsrs);
    expect(idsAt(due - 1, reviewed)).not.toContain('topic:motion');
    expect(idsAt(due, reviewed)[0]).toBe('topic:motion');
  });

  it('limits the cards that were never reviewed', () => {
    const many = subjectWithTree([
      ['root', null],
      ...Array.from({ length: 12 }, (_, index) => [`n${index}`, 'root'] as const),
    ]);
    const queue = reviewQueue(cardsOf(studySubject(many)), new Map(), 0);
    expect(queue.map(({ id }) => id)).toEqual(
      Array.from({ length: NEW_CARDS_PER_SESSION }, (_, index) => `node:n${index}`),
    );
  });
});
