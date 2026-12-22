import { copyKnownFields, decode, describeProblems } from '../domain/decoding/decoder';
import { parseJson } from '../domain/decoding/json';
import { type IntakeDraft, intakeDraft } from '../domain/kb-intake/intake-draft';
import { withoutApiKeys } from '../domain/redaction/redact-api-keys';
import type { LocalDatabase } from './database';

interface DraftRow {
  readonly content: string;
  readonly copied: string;
  readonly applied_at: number | null;
  readonly updated_at: number;
}

/** Null when the student has no study set in progress. */
export async function readIntakeDraft(database: LocalDatabase): Promise<IntakeDraft | null> {
  const [row] = await database.select<DraftRow[]>('SELECT * FROM intake_draft');
  if (row === undefined) return null;
  const stored = decode(
    intakeDraft,
    withoutApiKeys({
      content: parseJson(row.content),
      copied: parseJson(row.copied),
      appliedAt: row.applied_at,
      updatedAt: row.updated_at,
    }),
  );
  if (stored.ok) return stored.value;
  // The path of an unknown field quotes its name, which is a part of the content.
  const problems = stored.problems.map(({ path, code }) => ({
    path: code === 'unknown-field' ? 'content' : path,
    code,
  }));
  throw new RangeError(
    `SQLite holds a broken study set in progress: ${describeProblems(problems)}`,
  );
}

/** Replaces the one that is there. */
export async function saveIntakeDraft(database: LocalDatabase, draft: IntakeDraft): Promise<void> {
  const { content, copied, appliedAt, updatedAt } = copyKnownFields(
    intakeDraft,
    withoutApiKeys(draft),
  );
  await database.execute(
    `INSERT INTO intake_draft (id, content, copied, applied_at, updated_at) VALUES (1, ?, ?, ?, ?)
    ON CONFLICT (id) DO UPDATE SET
      content = excluded.content,
      copied = excluded.copied,
      applied_at = excluded.applied_at,
      updated_at = excluded.updated_at`,
    [JSON.stringify(content), JSON.stringify(copied), appliedAt, updatedAt],
  );
}

export async function deleteIntakeDraft(database: LocalDatabase): Promise<void> {
  await database.execute('DELETE FROM intake_draft');
}
