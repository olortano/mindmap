CREATE TABLE card_progress (
  subject_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  mastery REAL NOT NULL CHECK (mastery BETWEEN 0 AND 1),
  review_count INTEGER NOT NULL CHECK (review_count > 0),
  fsrs_stability REAL NOT NULL CHECK (fsrs_stability > 0),
  fsrs_difficulty REAL NOT NULL CHECK (fsrs_difficulty BETWEEN 1 AND 10),
  fsrs_reviewed_at INTEGER NOT NULL,
  PRIMARY KEY (subject_id, card_id)
) STRICT;

INSERT INTO card_progress (
  subject_id, card_id, mastery, review_count, fsrs_stability, fsrs_difficulty, fsrs_reviewed_at
)
SELECT
  subject_id, 'topic:' || topic_id, mastery, review_count, fsrs_stability, fsrs_difficulty,
  fsrs_reviewed_at
FROM topic_progress;

DROP TABLE topic_progress;
