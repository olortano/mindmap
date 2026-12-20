import { type FsrsState, type Rating, reviewCard } from '../fsrs/fsrs-state';
import { updateMastery } from '../mastery/knowledge-tracing';

export interface TopicProgress {
  readonly subjectId: string;
  readonly topicId: string;
  /** Probability that the student knows the topic. */
  readonly mastery: number;
  readonly reviewCount: number;
  readonly fsrs: FsrsState;
}

export type KnowledgeState = 'untouched' | 'weak' | 'mastered';

const INITIAL_MASTERY = 0.2;
const MASTERED_FROM = 0.95;

/** Returns the progress after one self-rated review. `previous` is null for the first review. */
export function recordReview(
  { subjectId, topicId }: { readonly subjectId: string; readonly topicId: string },
  previous: TopicProgress | null,
  rating: Rating,
  now: number,
): TopicProgress {
  return {
    subjectId,
    topicId,
    mastery: updateMastery(previous?.mastery ?? INITIAL_MASTERY, rating !== 'again'),
    reviewCount: (previous?.reviewCount ?? 0) + 1,
    fsrs: reviewCard(previous?.fsrs ?? null, rating, now),
  };
}

export function knowledgeState(progress: TopicProgress | null): KnowledgeState {
  if (progress === null) return 'untouched';
  return progress.mastery >= MASTERED_FROM ? 'mastered' : 'weak';
}
