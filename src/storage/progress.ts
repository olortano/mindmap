import type { TopicProgress } from '../domain/progress/topic-progress';
import type { LocalDatabase } from './database';

interface ProgressRow {
  readonly subject_id: string;
  readonly topic_id: string;
  readonly mastery: number;
  readonly review_count: number;
  readonly fsrs_stability: number;
  readonly fsrs_difficulty: number;
  readonly fsrs_reviewed_at: number;
}

const UPSERT = `
  INSERT INTO topic_progress (
    subject_id, topic_id, mastery, review_count, fsrs_stability, fsrs_difficulty, fsrs_reviewed_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (subject_id, topic_id) DO UPDATE SET
    mastery = excluded.mastery,
    review_count = excluded.review_count,
    fsrs_stability = excluded.fsrs_stability,
    fsrs_difficulty = excluded.fsrs_difficulty,
    fsrs_reviewed_at = excluded.fsrs_reviewed_at`;

export async function readProgress(database: LocalDatabase): Promise<TopicProgress[]> {
  const rows = await database.select<ProgressRow[]>(
    'SELECT * FROM topic_progress ORDER BY subject_id, topic_id',
  );
  return rows.map((row) => ({
    subjectId: row.subject_id,
    topicId: row.topic_id,
    mastery: row.mastery,
    reviewCount: row.review_count,
    fsrs: {
      stability: row.fsrs_stability,
      difficulty: row.fsrs_difficulty,
      reviewedAt: row.fsrs_reviewed_at,
    },
  }));
}

export async function saveProgress(
  database: LocalDatabase,
  progress: TopicProgress,
): Promise<void> {
  await database.execute(UPSERT, toValues(progress));
}

export async function importProgress(
  database: LocalDatabase,
  progress: TopicProgress,
): Promise<void> {
  await database.execute(
    `${UPSERT} WHERE excluded.fsrs_reviewed_at > topic_progress.fsrs_reviewed_at`,
    toValues(progress),
  );
}

function toValues({ subjectId, topicId, mastery, reviewCount, fsrs }: TopicProgress) {
  return [
    subjectId,
    topicId,
    mastery,
    reviewCount,
    fsrs.stability,
    fsrs.difficulty,
    fsrs.reviewedAt,
  ];
}
