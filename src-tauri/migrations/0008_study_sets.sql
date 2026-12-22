-- Study sets made from course material. Holds text only, never the file that it came from.
-- There is no foreign key to card_progress, in either direction: a new version of a set may drop a
-- flashcard and bring it back later, and the review history must survive both.
CREATE TABLE kb_subjects (
  id TEXT PRIMARY KEY NOT NULL,
  content TEXT NOT NULL CHECK (
    json_valid(content) AND json_type(content) = 'object' AND json_extract(content, '$.id') IS id
  ),
  applied_at INTEGER NOT NULL CHECK (applied_at BETWEEN 0 AND 253402300799999)
) STRICT;

CREATE TABLE kb_topics (
  subject_id TEXT NOT NULL REFERENCES kb_subjects (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  content TEXT NOT NULL CHECK (
    json_valid(content) AND json_type(content) = 'object' AND json_extract(content, '$.id') IS id
  ),
  PRIMARY KEY (subject_id, id),
  UNIQUE (subject_id, position)
) STRICT;

CREATE TABLE kb_terms (
  subject_id TEXT NOT NULL REFERENCES kb_subjects (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  content TEXT NOT NULL CHECK (
    json_valid(content) AND json_type(content) = 'object' AND json_extract(content, '$.id') IS id
  ),
  PRIMARY KEY (subject_id, id),
  UNIQUE (subject_id, position)
) STRICT;

CREATE TABLE kb_exercises (
  subject_id TEXT NOT NULL REFERENCES kb_subjects (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  content TEXT NOT NULL CHECK (
    json_valid(content)
    AND json_type(content) = 'object'
    AND json_extract(content, '$.id') IS id
    AND json_extract(content, '$.topicId') IS topic_id
  ),
  PRIMARY KEY (subject_id, id),
  UNIQUE (subject_id, position),
  FOREIGN KEY (subject_id, topic_id) REFERENCES kb_topics (subject_id, id) ON DELETE CASCADE
) STRICT;

-- The card of a flashcard in card_progress is 'flashcard:' || id.
CREATE TABLE kb_flashcards (
  subject_id TEXT NOT NULL REFERENCES kb_subjects (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  position INTEGER NOT NULL CHECK (position >= 0),
  question_pl TEXT NOT NULL CHECK (trim(question_pl) <> ''),
  question_en TEXT NOT NULL CHECK (trim(question_en) <> ''),
  answer_pl TEXT NOT NULL CHECK (trim(answer_pl) <> ''),
  answer_en TEXT NOT NULL CHECK (trim(answer_en) <> ''),
  source_ref TEXT NOT NULL CHECK (json_valid(source_ref) AND json_type(source_ref) = 'object'),
  PRIMARY KEY (subject_id, id),
  UNIQUE (subject_id, position),
  FOREIGN KEY (subject_id, topic_id) REFERENCES kb_topics (subject_id, id) ON DELETE CASCADE
) STRICT;

-- The SQL plugin cannot hold a transaction across calls. One INSERT into this view replaces a whole
-- study set, or changes nothing at all.
CREATE VIEW applied_study_sets (subject, flashcards, applied_at) AS
SELECT NULL, NULL, NULL WHERE false;

CREATE TRIGGER apply_study_set INSTEAD OF INSERT ON applied_study_sets
BEGIN
  DELETE FROM kb_subjects WHERE id = json_extract(NEW.subject, '$.id');

  INSERT INTO kb_subjects (id, content, applied_at) VALUES (
    json_extract(NEW.subject, '$.id'),
    json_remove(NEW.subject, '$.topics', '$.glossary', '$.exercises'),
    NEW.applied_at
  );

  INSERT INTO kb_topics (subject_id, id, position, content)
  SELECT json_extract(NEW.subject, '$.id'), json_extract(value, '$.id'), key, value
  FROM json_each(NEW.subject, '$.topics');

  INSERT INTO kb_terms (subject_id, id, position, content)
  SELECT json_extract(NEW.subject, '$.id'), json_extract(value, '$.id'), key, value
  FROM json_each(NEW.subject, '$.glossary');

  INSERT INTO kb_exercises (subject_id, id, topic_id, position, content)
  SELECT
    json_extract(NEW.subject, '$.id'), json_extract(value, '$.id'),
    json_extract(value, '$.topicId'), key, value
  FROM json_each(NEW.subject, '$.exercises');

  INSERT INTO kb_flashcards (
    subject_id, id, topic_id, position, question_pl, question_en, answer_pl, answer_en, source_ref
  )
  SELECT
    json_extract(NEW.subject, '$.id'), json_extract(value, '$.id'),
    json_extract(value, '$.topicId'), key,
    json_extract(value, '$.question.pl'), json_extract(value, '$.question.en'),
    json_extract(value, '$.answer.pl'), json_extract(value, '$.answer.en'),
    json_extract(value, '$.sourceRef')
  FROM json_each(NEW.flashcards);
END;
