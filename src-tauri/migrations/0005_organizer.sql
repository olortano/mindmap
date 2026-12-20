-- No foreign key on subject_id: a later knowledge base may drop a subject, and the deadline must
-- survive. The date functions give back another text, or NULL, for a day or an hour that does not
-- exist. Some versions of SQLite let 24:00 through, so it has its own limit.
CREATE TABLE organizer_entries (
  id TEXT PRIMARY KEY NOT NULL,
  subject_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('exam', 'credit', 'test', 'quiz', 'project', 'deadline')),
  note TEXT NOT NULL,
  due_date TEXT NOT NULL CHECK (due_date IS date(due_date)),
  due_time TEXT CHECK (due_time IS strftime('%H:%M', due_time) AND due_time < '24:00'),
  weight INTEGER NOT NULL CHECK (weight BETWEEN 1 AND 100),
  is_completed INTEGER NOT NULL CHECK (is_completed IN (0, 1)),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
) STRICT;

CREATE TABLE study_checks (
  day TEXT NOT NULL CHECK (day IS date(day)),
  task_id TEXT NOT NULL,
  PRIMARY KEY (day, task_id)
) STRICT;
