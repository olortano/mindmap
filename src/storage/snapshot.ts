import type { Snapshot } from '../domain/snapshot/snapshot';
import { importAttempt, readAttempts } from './attempts';
import type { LocalDatabase } from './database';
import { importProgress, readProgress } from './progress';
import { importSetting, readSettings } from './settings';
import { importSubject, readSubjects } from './subjects';

/** Reads everything in a fixed order, so equal databases give equal exports. */
export async function readSnapshot(database: LocalDatabase, now: number): Promise<Snapshot> {
  return {
    schemaVersion: 3,
    exportedAt: new Date(now).toISOString(),
    settings: await readSettings(database),
    subjects: await readSubjects(database),
    progress: await readProgress(database),
    attempts: await readAttempts(database),
  };
}

/**
 * Adds what is missing and takes over later reviews; see `previewImport` for the same rules as
 * counts. The SQL plugin cannot hold a transaction across calls, so every statement stands on its
 * own: after an interruption, importing the same file again finishes the job. Progress goes before
 * attempts, because SQLite refuses an attempt without its flashcard.
 */
export async function importSnapshot(database: LocalDatabase, snapshot: Snapshot): Promise<void> {
  for (const subject of snapshot.subjects) await importSubject(database, subject);
  for (const progress of snapshot.progress) await importProgress(database, progress);
  for (const attempt of snapshot.attempts) await importAttempt(database, attempt);
  for (const [key, value] of Object.entries(snapshot.settings)) {
    await importSetting(database, key, value);
  }
}
