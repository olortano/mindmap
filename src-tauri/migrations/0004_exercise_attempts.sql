CREATE TABLE exercise_attempts (
  subject_id TEXT NOT NULL,
  exercise_id TEXT NOT NULL,
  answered_at INTEGER NOT NULL CHECK (answered_at >= 0),
  variant INTEGER NOT NULL CHECK (variant > 0),
  answer REAL NOT NULL,
  unit TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('correct', 'wrong-value', 'wrong-unit')),
  hints_used INTEGER NOT NULL CHECK (hints_used >= 0),
  card_id TEXT,
  PRIMARY KEY (subject_id, exercise_id, answered_at),
  FOREIGN KEY (subject_id, card_id) REFERENCES card_progress (subject_id, card_id),
  CHECK (outcome = 'correct' OR card_id IS NOT NULL)
) STRICT;

-- The SQL plugin cannot hold a transaction across calls. One INSERT into this view saves an attempt,
-- the review of its topic and the review of its flashcard together, or nothing at all.
CREATE VIEW graded_answers (
  subject_id, exercise_id, answered_at, variant, answer, unit, outcome, hints_used,
  topic_card_id, topic_mastery, topic_review_count, topic_fsrs_stability, topic_fsrs_difficulty,
  topic_fsrs_reviewed_at,
  card_id, card_mastery, card_review_count, card_fsrs_stability, card_fsrs_difficulty,
  card_fsrs_reviewed_at
) AS
SELECT
  NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL,
  NULL, NULL, NULL, NULL, NULL, NULL,
  NULL, NULL, NULL, NULL, NULL, NULL
WHERE false;

CREATE TRIGGER save_graded_answer INSTEAD OF INSERT ON graded_answers
BEGIN
  INSERT INTO card_progress (
    subject_id, card_id, mastery, review_count, fsrs_stability, fsrs_difficulty, fsrs_reviewed_at
  ) VALUES (
    NEW.subject_id, NEW.topic_card_id, NEW.topic_mastery, NEW.topic_review_count,
    NEW.topic_fsrs_stability, NEW.topic_fsrs_difficulty, NEW.topic_fsrs_reviewed_at
  )
  ON CONFLICT (subject_id, card_id) DO UPDATE SET
    mastery = excluded.mastery,
    review_count = excluded.review_count,
    fsrs_stability = excluded.fsrs_stability,
    fsrs_difficulty = excluded.fsrs_difficulty,
    fsrs_reviewed_at = excluded.fsrs_reviewed_at;

  INSERT INTO card_progress (
    subject_id, card_id, mastery, review_count, fsrs_stability, fsrs_difficulty, fsrs_reviewed_at
  )
  SELECT
    NEW.subject_id, NEW.card_id, NEW.card_mastery, NEW.card_review_count,
    NEW.card_fsrs_stability, NEW.card_fsrs_difficulty, NEW.card_fsrs_reviewed_at
  WHERE NEW.card_id IS NOT NULL
  ON CONFLICT (subject_id, card_id) DO UPDATE SET
    mastery = excluded.mastery,
    review_count = excluded.review_count,
    fsrs_stability = excluded.fsrs_stability,
    fsrs_difficulty = excluded.fsrs_difficulty,
    fsrs_reviewed_at = excluded.fsrs_reviewed_at;

  INSERT INTO exercise_attempts (
    subject_id, exercise_id, answered_at, variant, answer, unit, outcome, hints_used, card_id
  ) VALUES (
    NEW.subject_id, NEW.exercise_id, NEW.answered_at, NEW.variant, NEW.answer, NEW.unit,
    NEW.outcome, NEW.hints_used, NEW.card_id
  );
END;
