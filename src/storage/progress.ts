import type { CardProgress } from '../domain/progress/card-progress';
import type { LocalDatabase } from './database';

interface ProgressRow {
  readonly subject_id: string;
  readonly card_id: string;
  readonly mastery: number;
  readonly review_count: number;
  readonly fsrs_stability: number;
  readonly fsrs_difficulty: number;
  readonly fsrs_reviewed_at: number;
}

const UPSERT = `
  INSERT INTO card_progress (
    subject_id, card_id, mastery, review_count, fsrs_stability, fsrs_difficulty, fsrs_reviewed_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (subject_id, card_id) DO UPDATE SET
    mastery = excluded.mastery,
    review_count = excluded.review_count,
    fsrs_stability = excluded.fsrs_stability,
    fsrs_difficulty = excluded.fsrs_difficulty,
    fsrs_reviewed_at = excluded.fsrs_reviewed_at`;

export async function readProgress(database: LocalDatabase): Promise<CardProgress[]> {
  const rows = await database.select<ProgressRow[]>(
    'SELECT * FROM card_progress ORDER BY subject_id, card_id',
  );
  return rows.map((row) => ({
    subjectId: row.subject_id,
    cardId: row.card_id,
    mastery: row.mastery,
    reviewCount: row.review_count,
    fsrs: {
      stability: row.fsrs_stability,
      difficulty: row.fsrs_difficulty,
      reviewedAt: row.fsrs_reviewed_at,
    },
  }));
}

export async function saveProgress(database: LocalDatabase, progress: CardProgress): Promise<void> {
  await database.execute(UPSERT, toValues(progress));
}

export async function importProgress(
  database: LocalDatabase,
  progress: CardProgress,
): Promise<void> {
  await database.execute(
    `${UPSERT} WHERE (excluded.fsrs_reviewed_at, excluded.review_count)
      > (card_progress.fsrs_reviewed_at, card_progress.review_count)`,
    toValues(progress),
  );
}

function toValues(progress: CardProgress) {
  return [progress.subjectId, ...toReviewValues(progress)];
}

/** From `card_id` on, in the order of the columns. */
export function toReviewValues({ cardId, mastery, reviewCount, fsrs }: CardProgress) {
  return [cardId, mastery, reviewCount, fsrs.stability, fsrs.difficulty, fsrs.reviewedAt];
}
