-- The study set that the student is working on. At most one row. Texts may be blank and numbers null
-- until it is applied. `copied` holds the passages that the model took over word for word, so the
-- check for them works after a restart without keeping the course material itself.
CREATE TABLE intake_draft (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  content TEXT NOT NULL CHECK (json_valid(content) AND json_type(content) = 'object'),
  copied TEXT NOT NULL CHECK (json_valid(copied) AND json_type(copied) = 'array'),
  -- NULL before the set was applied for the first time.
  applied_at INTEGER CHECK (applied_at BETWEEN 0 AND 253402300799999),
  updated_at INTEGER NOT NULL CHECK (updated_at BETWEEN 0 AND 253402300799999)
) STRICT;
