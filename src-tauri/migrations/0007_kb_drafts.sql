-- Additions to the public knowledge base that wait on this device. Holds no API keys and no GitHub
-- tokens: those live in the OS keychain.
-- No foreign key on subject_id: a later knowledge base may drop a subject, and the draft must survive.
-- A missing `$.kind` is NULL, and a CHECK lets NULL through, so the kinds are compared with IS.
CREATE TABLE kb_drafts (
  id TEXT PRIMARY KEY NOT NULL,
  subject_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('topic', 'term', 'exercise')),
  content TEXT NOT NULL CHECK (
    json_valid(content)
    AND json_type(content) = 'object'
    AND json_extract(content, '$.kind') IS kind
  ),
  updated_at INTEGER NOT NULL CHECK (updated_at BETWEEN 0 AND 253402300799999)
) STRICT;
