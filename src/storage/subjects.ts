import { decodeSubject } from '../domain/knowledge/decode-subject';
import type { Subject } from '../domain/knowledge/subject';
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
