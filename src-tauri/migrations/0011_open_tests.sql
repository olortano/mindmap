-- Finished tests with open-ended questions. No foreign key on subject_id, for the reasons given in
-- 0010_course_topics.sql.
CREATE TABLE open_tests (
  id TEXT PRIMARY KEY NOT NULL,
  subject_id TEXT NOT NULL,
  locale TEXT NOT NULL CHECK (locale IN ('pl', 'en')),
  made_by TEXT NOT NULL CHECK (made_by IN ('device', 'model')),
  started_at INTEGER NOT NULL CHECK (started_at BETWEEN 0 AND 253402300799999),
  finished_at INTEGER NOT NULL CHECK (finished_at BETWEEN started_at AND 253402300799999)
) STRICT;

-- A model gives a score with its reasons. A student who compares the answer gives a verdict.
CREATE TABLE open_test_answers (
  test_id TEXT NOT NULL REFERENCES open_tests (id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position >= 0),
  about TEXT NOT NULL CHECK (trim(about) <> ''),
  question TEXT NOT NULL CHECK (trim(question) <> ''),
  reference TEXT NOT NULL CHECK (trim(reference) <> ''),
  terms TEXT NOT NULL CHECK (json_valid(terms) AND json_type(terms) = 'array'),
  answer TEXT NOT NULL,
  verdict TEXT CHECK (verdict IN ('correct', 'partial', 'incorrect')),
  score INTEGER CHECK (score BETWEEN 0 AND 100),
  strengths TEXT CHECK (json_valid(strengths) AND json_type(strengths) = 'array'),
  gaps TEXT CHECK (json_valid(gaps) AND json_type(gaps) = 'array'),
  PRIMARY KEY (test_id, position),
  CHECK ((verdict IS NULL) = (score IS NOT NULL)),
  CHECK ((score IS NULL) = (strengths IS NULL) AND (score IS NULL) = (gaps IS NULL)),
  CHECK (score IS NULL OR trim(answer) <> '')
) STRICT;

-- The SQL plugin cannot hold a transaction across calls. One INSERT into this view saves a test with
-- all its answers, or nothing at all. Saving the same test again changes nothing.
CREATE VIEW finished_open_tests (
  id, subject_id, locale, made_by, started_at, finished_at, answers
) AS
SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL WHERE false;

CREATE TRIGGER save_open_test INSTEAD OF INSERT ON finished_open_tests
WHEN NOT EXISTS (SELECT 1 FROM open_tests WHERE id = NEW.id)
BEGIN
  INSERT INTO open_tests (id, subject_id, locale, made_by, started_at, finished_at)
  VALUES (NEW.id, NEW.subject_id, NEW.locale, NEW.made_by, NEW.started_at, NEW.finished_at);

  INSERT INTO open_test_answers (
    test_id, position, about, question, reference, terms, answer, verdict, score, strengths, gaps
  )
  SELECT
    NEW.id, key,
    json_extract(value, '$.question.about'), json_extract(value, '$.question.text'),
    json_extract(value, '$.question.reference'), json_extract(value, '$.question.terms'),
    json_extract(value, '$.text'),
    json_extract(value, '$.grade.verdict'), json_extract(value, '$.grade.score'),
    json_extract(value, '$.grade.right'), json_extract(value, '$.grade.missing')
  FROM json_each(NEW.answers);
END;
