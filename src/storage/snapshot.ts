import type { Snapshot } from '../domain/snapshot/snapshot';
import { importAttempt, readAttempts } from './attempts';
import { importTopic, readTopicRecords } from './course-topics';
import type { LocalDatabase } from './database';
import { importKbDraft, readKbDrafts } from './kb-drafts';
import { importOpenTest, readOpenTests } from './open-tests';
import { importCheck, importEntry, readOrganizer } from './organizer';
import { importProgress, readProgress } from './progress';
import { importSetting, readSettings } from './settings';
import { importStudySet, readStudySets } from './study-sets';
import { importSubject, readSubjects } from './subjects';
import { importProvider, importThread, readTutor } from './tutor';

/** Reads everything in a fixed order, so equal databases give equal exports. */
export async function readSnapshot(database: LocalDatabase, now: number): Promise<Snapshot> {
  return {
    schemaVersion: 9,
    exportedAt: new Date(now).toISOString(),
    settings: await readSettings(database),
    subjects: await readSubjects(database),
    progress: await readProgress(database),
    attempts: await readAttempts(database),
    organizer: await readOrganizer(database),
    tutor: await readTutor(database),
    kbDrafts: await readKbDrafts(database),
    studySets: await readStudySets(database),
    topics: await readTopicRecords(database),
    openTests: await readOpenTests(database),
  };
}

/**
 * Adds what is missing and takes over later reviews, entries, drafts, study sets, pinned topics and
 * topics with their files and maps; see `previewImport` for the same rules as counts. The SQL plugin
 * cannot hold a transaction across calls, so every statement stands on its own: after an
 * interruption, importing the same file again finishes the job.
 * Progress goes before attempts, because SQLite refuses an attempt without its flashcard.
 */
export async function importSnapshot(database: LocalDatabase, snapshot: Snapshot): Promise<void> {
  for (const subject of snapshot.subjects) await importSubject(database, subject);
  for (const progress of snapshot.progress) await importProgress(database, progress);
  for (const attempt of snapshot.attempts) await importAttempt(database, attempt);
  for (const entry of snapshot.organizer.entries) await importEntry(database, entry);
  for (const check of snapshot.organizer.checks) await importCheck(database, check);
  for (const [key, value] of Object.entries(snapshot.settings)) {
    await importSetting(database, key, value);
  }
  const { provider, threads } = snapshot.tutor;
  for (const thread of threads) await importThread(database, thread);
  if (provider !== null) await importProvider(database, provider);
  for (const draft of snapshot.kbDrafts) await importKbDraft(database, draft);
  for (const set of snapshot.studySets) await importStudySet(database, set);
  for (const topic of snapshot.topics) await importTopic(database, topic);
  for (const test of snapshot.openTests) await importOpenTest(database, test);
}
