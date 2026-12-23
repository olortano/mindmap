import { copyKnownFields } from '../domain/decoding/decoder';
import { decodeSubject, subject as subjectDecoder } from '../domain/knowledge/decode-subject';
import type { Subject } from '../domain/knowledge/subject';
import { withoutApiKeys } from '../domain/redaction/redact-api-keys';
import type { LocalDatabase } from './database';

const INSERT = 'INSERT INTO subjects (id, content) VALUES (?, ?) ON CONFLICT (id)';

export async function readSubjects(database: LocalDatabase): Promise<Subject[]> {
  const rows = await database.select<{ content: string }[]>(
    'SELECT content FROM subjects ORDER BY id',
  );
  return rows.map(({ content }) => decodeSubject(JSON.parse(content)));
}

/** Brings the stored copies up to the bundled version and leaves unchanged rows alone. */
export async function saveStarterSubjects(
  database: LocalDatabase,
  subjects: readonly Subject[],
): Promise<void> {
  for (const subject of subjects) {
    await database.execute(
      `${INSERT} DO UPDATE SET content = excluded.content WHERE content <> excluded.content`,
      [subject.id, JSON.stringify(subject)],
    );
  }
}

export async function importSubject(database: LocalDatabase, subject: Subject): Promise<void> {
  await database.execute(`${INSERT} DO NOTHING`, [subject.id, JSON.stringify(subject)]);
}

/**
 * Saves a subject that the student made. Throws when the id is taken, also by a study set, which
 * would hide the new subject.
 */
export async function saveNewSubject(database: LocalDatabase, subject: Subject): Promise<void> {
  const safe = copyKnownFields(subjectDecoder, withoutApiKeys(subject));
  const taken = await database.select<unknown[]>('SELECT id FROM kb_subjects WHERE id = ?', [
    safe.id,
  ]);
  if (taken.length > 0) throw new RangeError(`The subject id ${safe.id} is taken by a study set`);
  await database.execute('INSERT INTO subjects (id, content) VALUES (?, ?)', [
    safe.id,
    JSON.stringify(safe),
  ]);
}
