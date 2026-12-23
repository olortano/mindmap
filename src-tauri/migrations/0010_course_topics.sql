-- Topics of a subject, one per class. No foreign key on subject_id: a subject can live in subjects or
-- in kb_subjects, applying a study set again deletes its row for a moment, and a later knowledge base
-- may drop a subject. The topics must survive all of that.
CREATE TABLE course_topics (
  id TEXT PRIMARY KEY NOT NULL,
  subject_id TEXT NOT NULL,
  label TEXT NOT NULL CHECK (length(label) <= 40),
  title TEXT NOT NULL CHECK (trim(title) <> '' AND length(title) <= 120),
  position INTEGER NOT NULL CHECK (position >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at BETWEEN 0 AND 253402300799999)
) STRICT;

-- Holds the text of a file without personal data, never the file itself.
CREATE TABLE topic_files (
  topic_id TEXT NOT NULL REFERENCES course_topics (id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (trim(name) <> ''),
  format TEXT NOT NULL CHECK (format IN ('pdf', 'pptx', 'markdown', 'text')),
  pages TEXT NOT NULL CHECK (
    json_valid(pages) AND json_type(pages) = 'array' AND json_array_length(pages) > 0
  ),
  added_at INTEGER NOT NULL CHECK (added_at BETWEEN 0 AND 253402300799999),
  PRIMARY KEY (topic_id, name)
) STRICT;

-- `sources` names the files that the map was made from, with the time each was added.
CREATE TABLE topic_maps (
  topic_id TEXT PRIMARY KEY NOT NULL REFERENCES course_topics (id) ON DELETE CASCADE,
  made_by TEXT NOT NULL CHECK (made_by IN ('device', 'model')),
  sources TEXT NOT NULL CHECK (json_valid(sources) AND json_type(sources) = 'array'),
  subject TEXT NOT NULL CHECK (json_valid(subject) AND json_type(subject) = 'object'),
  flashcards TEXT NOT NULL CHECK (json_valid(flashcards) AND json_type(flashcards) = 'array'),
  made_at INTEGER NOT NULL CHECK (made_at BETWEEN 0 AND 253402300799999)
) STRICT;
