-- Holds no API keys: those live in the OS keychain. At most one row. Cloud providers have a fixed
-- address. Plain HTTP stays on this computer, and no address can carry a password or a query.
CREATE TABLE tutor_provider (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  provider TEXT NOT NULL CHECK (
    provider IN (
      'openai', 'xai', 'anthropic', 'gemini', 'openrouter', 'ollama', 'lm-studio', 'custom'
    )
  ),
  model TEXT NOT NULL CHECK (length(model) BETWEEN 1 AND 200),
  base_url TEXT CHECK (
    base_url NOT GLOB '*[@?# ]*' AND (
      base_url GLOB 'http://localhost[:/]*'
      OR base_url GLOB 'http://127.0.0.1[:/]*'
      OR (provider = 'custom' AND base_url GLOB 'https://*')
    )
  ),
  CHECK (
    (base_url IS NULL) = (provider IN ('openai', 'xai', 'anthropic', 'gemini', 'openrouter'))
  )
) STRICT;

-- No foreign key on subject_id, topic_id and the terms: a later knowledge base may drop them, and the
-- conversation must survive.
-- Times end with the year 9999, as in the export format. A later one would make every read fail.
CREATE TABLE tutor_threads (
  id TEXT PRIMARY KEY NOT NULL,
  subject_id TEXT NOT NULL,
  started_at INTEGER NOT NULL CHECK (started_at BETWEEN 0 AND 253402300799999),
  topic_id TEXT,
  pinned_at INTEGER CHECK (pinned_at BETWEEN 0 AND 253402300799999),
  CHECK ((topic_id IS NULL) = (pinned_at IS NULL))
) STRICT;

CREATE TABLE tutor_messages (
  thread_id TEXT NOT NULL REFERENCES tutor_threads (id) ON DELETE CASCADE,
  sent_at INTEGER NOT NULL CHECK (sent_at BETWEEN 0 AND 253402300799999),
  role TEXT NOT NULL CHECK (role IN ('student', 'tutor')),
  request TEXT CHECK (request IN ('question', 'simpler', 'example', 'analogy')),
  text TEXT NOT NULL,
  PRIMARY KEY (thread_id, sent_at),
  CHECK ((role = 'student') = (request IS NOT NULL)),
  CHECK ((text = '') = (request IS NOT NULL AND request <> 'question'))
) STRICT;

CREATE TABLE tutor_quiz_questions (
  thread_id TEXT NOT NULL REFERENCES tutor_threads (id) ON DELETE CASCADE,
  asked_at INTEGER NOT NULL CHECK (asked_at BETWEEN 0 AND 253402300799999),
  position INTEGER NOT NULL CHECK (position >= 0),
  term_id TEXT NOT NULL,
  option_ids TEXT NOT NULL CHECK (
    json_valid(option_ids)
    AND json_type(option_ids) = 'array'
    AND json_array_length(option_ids) BETWEEN 2 AND 4
  ),
  chosen_id TEXT,
  PRIMARY KEY (thread_id, asked_at, position),
  CHECK (instr(option_ids, json_quote(term_id)) > 0),
  CHECK (chosen_id IS NULL OR instr(option_ids, json_quote(chosen_id)) > 0)
) STRICT;
