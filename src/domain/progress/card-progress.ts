import { type FsrsState, type Rating, reviewCard } from '../fsrs/fsrs-state';
import { updateMastery } from '../mastery/knowledge-tracing';

export interface CardProgress {
  readonly subjectId: string;
  readonly cardId: string;
  /** Probability that the student knows what is on the card. */
  readonly mastery: number;
  readonly reviewCount: number;
  readonly fsrs: FsrsState;
}

export type ProgressByCard = ReadonlyMap<string, CardProgress>;

export type KnowledgeState = 'untouched' | 'weak' | 'mastered';

const INITIAL_MASTERY = 0.2;
const MASTERED_FROM = 0.95;

/** Returns the progress after one self-rated review. `previous` is null for the first review. */
export function recordReview(
  { subjectId, cardId }: { readonly subjectId: string; readonly cardId: string },
  previous: CardProgress | null,
  rating: Rating,
  now: number,
): CardProgress {
  return {
    subjectId,
    cardId,
    mastery: masteryAfter(previous?.mastery ?? null, rating),
    reviewCount: (previous?.reviewCount ?? 0) + 1,
    fsrs: reviewCard(previous?.fsrs ?? null, rating, now),
  };
}

/** `mastery` is null for a card that was never reviewed. */
export function masteryAfter(mastery: number | null, rating: Rating): number {
  return updateMastery(mastery ?? INITIAL_MASTERY, rating !== 'again');
}

export function knowledgeState(progress: CardProgress | null): KnowledgeState {
  if (progress === null) return 'untouched';
  return progress.mastery >= MASTERED_FROM ? 'mastered' : 'weak';
}

export function progressOf(progress: readonly CardProgress[], subjectId: string): ProgressByCard {
  return new Map(
    progress.filter((item) => item.subjectId === subjectId).map((item) => [item.cardId, item]),
  );
}
