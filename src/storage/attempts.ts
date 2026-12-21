import type { Outcome } from '../domain/exercises/answer';
import type { ExerciseAttempt, GradedAnswer } from '../domain/exercises/attempt';
import { redactApiKeys } from '../domain/redaction/redact-api-keys';
import type { LocalDatabase } from './database';
import { toReviewValues } from './progress';

interface AttemptRow {
  readonly subject_id: string;
  readonly exercise_id: string;
  readonly answered_at: number;
  readonly variant: number;
  readonly answer: number;
  readonly unit: string;
  readonly outcome: Outcome;
  readonly hints_used: number;
  readonly card_id: string | null;
}

export async function readAttempts(database: LocalDatabase): Promise<ExerciseAttempt[]> {
  const rows = await database.select<AttemptRow[]>(
    'SELECT * FROM exercise_attempts ORDER BY subject_id, exercise_id, answered_at',
  );
  return rows.map((row) => ({
    subjectId: row.subject_id,
    exerciseId: row.exercise_id,
    answeredAt: row.answered_at,
    variant: row.variant,
    answer: row.answer,
    unit: redactApiKeys(row.unit),
    outcome: row.outcome,
    hintsUsed: row.hints_used,
    cardId: row.card_id,
  }));
}

/** Saves the attempt and both reviews, or nothing. A trigger in 0004_exercise_attempts.sql does it. */
export async function saveGradedAnswer(
  database: LocalDatabase,
  { attempt, topic, card }: GradedAnswer,
): Promise<void> {
  const noCard = [null, null, null, null, null, null];
  await database.execute(
    `INSERT INTO graded_answers (
      subject_id, exercise_id, answered_at, variant, answer, unit, outcome, hints_used,
      topic_card_id, topic_mastery, topic_review_count, topic_fsrs_stability,
      topic_fsrs_difficulty, topic_fsrs_reviewed_at,
      card_id, card_mastery, card_review_count, card_fsrs_stability, card_fsrs_difficulty,
      card_fsrs_reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      ...toAttemptValues(attempt),
      ...toReviewValues(topic),
      ...(card === null ? noCard : toReviewValues(card)),
    ],
  );
}

/** Answers never change once given, so one that is already here stays. */
export async function importAttempt(
  database: LocalDatabase,
  attempt: ExerciseAttempt,
): Promise<void> {
  await database.execute(
    `INSERT INTO exercise_attempts (
      subject_id, exercise_id, answered_at, variant, answer, unit, outcome, hints_used, card_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (subject_id, exercise_id, answered_at) DO NOTHING`,
    [...toAttemptValues(attempt), attempt.cardId],
  );
}

function toAttemptValues(attempt: ExerciseAttempt) {
  const { subjectId, exerciseId, answeredAt, variant, answer, unit, outcome, hintsUsed } = attempt;
  const text = redactApiKeys(unit);
  return [subjectId, exerciseId, answeredAt, variant, answer, text, outcome, hintsUsed];
}
