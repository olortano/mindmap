import { copyKnownFields, decode, describeProblems } from '../domain/decoding/decoder';
import { type KbDraft, kbDraft } from '../domain/kb-contrib/draft';
import { redactApiKeys } from '../domain/redaction/redact-api-keys';
import type { LocalDatabase } from './database';

interface DraftRow {
  readonly id: string;
  readonly subject_id: string;
  readonly content: string;
  readonly updated_at: number;
}

const UPSERT_DRAFT = `
  INSERT INTO kb_drafts (id, subject_id, kind, content, updated_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (id) DO UPDATE SET
    subject_id = excluded.subject_id,
    kind = excluded.kind,
    content = excluded.content,
    updated_at = excluded.updated_at`;

/** Drafts come by subject, then from the one that was left alone the longest. */
export async function readKbDrafts(database: LocalDatabase): Promise<readonly KbDraft[]> {
  const rows = await database.select<DraftRow[]>(
    'SELECT id, subject_id, content, updated_at FROM kb_drafts ORDER BY subject_id, updated_at, id',
  );
  return rows.map(toDraft);
}

export async function saveKbDraft(database: LocalDatabase, draft: KbDraft): Promise<void> {
  await database.execute(UPSERT_DRAFT, toValues(draft));
}

export async function deleteKbDraft(database: LocalDatabase, id: string): Promise<void> {
  await database.execute('DELETE FROM kb_drafts WHERE id = ?', [id]);
}

export async function importKbDraft(database: LocalDatabase, draft: KbDraft): Promise<void> {
  await database.execute(
    `${UPSERT_DRAFT} WHERE excluded.updated_at > kb_drafts.updated_at`,
    toValues(draft),
  );
}

/** Throws on a draft that the decoder refuses, such as one whose subject is an API key. */
function toValues(draft: KbDraft) {
  const { id, subjectId, content, updatedAt } = copyKnownFields(kbDraft, withoutApiKeys(draft));
  return [id, subjectId, content.kind, JSON.stringify(content), updatedAt];
}

function toDraft({ id, subject_id, content, updated_at }: DraftRow): KbDraft {
  const stored = decode(
    kbDraft,
    withoutApiKeys({
      id,
      subjectId: subject_id,
      content: parseContent(content),
      updatedAt: updated_at,
    }),
  );
  if (stored.ok) return stored.value;
  // The path of an unknown field quotes its name, which is a part of the content.
  const problems = stored.problems.map(({ path, code }) => ({
    path: code === 'unknown-field' ? 'content' : path,
    code,
  }));
  throw new RangeError(`SQLite holds a broken draft: ${describeProblems(problems)}`);
}

function parseContent(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    // The error of JSON.parse quotes the text.
    throw new RangeError('SQLite holds a broken draft: content: not-json');
  }
}

/**
 * Redacts each text on its own. In JSON a line break is written as `\n`, and its letter right before
 * a key would hide the key.
 */
function withoutApiKeys<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), (_key, item: unknown) =>
    typeof item === 'string' ? redactApiKeys(item) : item,
  );
}
