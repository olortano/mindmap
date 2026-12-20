-- No foreign key links the two tables: a later knowledge base may drop a topic, and the progress
-- made on it must survive.
CREATE TABLE subjects (
  id TEXT PRIMARY KEY NOT NULL,
  content TEXT NOT NULL CHECK (json_valid(content))
) STRICT;

CREATE TABLE topic_progress (
  subject_id TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  mastery REAL NOT NULL CHECK (mastery BETWEEN 0 AND 1),
  review_count INTEGER NOT NULL CHECK (review_count > 0),
  fsrs_stability REAL NOT NULL CHECK (fsrs_stability > 0),
  fsrs_difficulty REAL NOT NULL CHECK (fsrs_difficulty BETWEEN 1 AND 10),
  fsrs_reviewed_at INTEGER NOT NULL,
  PRIMARY KEY (subject_id, topic_id)
) STRICT;
