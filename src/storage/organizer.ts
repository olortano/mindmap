import {
  type CivilDate,
  type ClockTime,
  parseCivilDate,
  parseClockTime,
} from '../domain/calendar/civil-date';
import type {
  EntryKind,
  Organizer,
  OrganizerChange,
  OrganizerEntry,
  StudyCheck,
} from '../domain/organizer/entry';
import { redactApiKeys } from '../domain/redaction/redact-api-keys';
import type { LocalDatabase } from './database';

interface EntryRow {
  readonly id: string;
  readonly subject_id: string | null;
  readonly kind: EntryKind;
  readonly note: string;
  readonly due_date: string;
  readonly due_time: string | null;
  readonly weight: number;
  readonly is_completed: 0 | 1;
  readonly updated_at: number;
}

interface CheckRow {
  readonly day: string;
  readonly task_id: string;
}

const UPSERT_ENTRY = `
  INSERT INTO organizer_entries (
    id, subject_id, kind, note, due_date, due_time, weight, is_completed, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (id) DO UPDATE SET
    subject_id = excluded.subject_id,
    kind = excluded.kind,
    note = excluded.note,
    due_date = excluded.due_date,
    due_time = excluded.due_time,
    weight = excluded.weight,
    is_completed = excluded.is_completed,
    updated_at = excluded.updated_at`;

/** Entries come by date, time and id, those without an hour first on their day. */
export async function readOrganizer(database: LocalDatabase): Promise<Organizer> {
  const entries = await database.select<EntryRow[]>(
    'SELECT * FROM organizer_entries ORDER BY due_date, due_time, id',
  );
  const checks = await database.select<CheckRow[]>(
    'SELECT * FROM study_checks ORDER BY day, task_id',
  );
  return {
    entries: entries.map(toEntry),
    checks: checks.map(({ day, task_id }) => ({ day: toCivilDate(day), taskId: task_id })),
  };
}

/** One statement for each change, because the SQL plugin cannot hold a transaction across calls. */
export async function saveOrganizerChange(
  database: LocalDatabase,
  change: OrganizerChange,
): Promise<void> {
  switch (change.type) {
    case 'save-entry':
      await database.execute(UPSERT_ENTRY, toValues(change.entry));
      return;
    case 'remove-entry':
      await database.execute('DELETE FROM organizer_entries WHERE id = ?', [change.entry.id]);
      return;
    case 'check':
      await importCheck(database, change.check);
      return;
    case 'uncheck':
      await database.execute('DELETE FROM study_checks WHERE day = ? AND task_id = ?', [
        change.check.day,
        change.check.taskId,
      ]);
      return;
  }
}

export async function importEntry(database: LocalDatabase, entry: OrganizerEntry): Promise<void> {
  await database.execute(
    `${UPSERT_ENTRY} WHERE excluded.updated_at > organizer_entries.updated_at`,
    toValues(entry),
  );
}

export async function importCheck(
  database: LocalDatabase,
  { day, taskId }: StudyCheck,
): Promise<void> {
  await database.execute(
    'INSERT INTO study_checks (day, task_id) VALUES (?, ?) ON CONFLICT (day, task_id) DO NOTHING',
    [day, taskId],
  );
}

function toEntry(row: EntryRow): OrganizerEntry {
  return {
    id: row.id,
    subjectId: row.subject_id,
    kind: row.kind,
    note: redactApiKeys(row.note),
    date: toCivilDate(row.due_date),
    time: row.due_time === null ? null : toClockTime(row.due_time),
    weight: row.weight,
    isCompleted: row.is_completed === 1,
    updatedAt: row.updated_at,
  };
}

function toValues(entry: OrganizerEntry) {
  const { id, subjectId, kind, note, date, time, weight, isCompleted, updatedAt } = entry;
  const text = redactApiKeys(note);
  return [id, subjectId, kind, text, date, time, weight, isCompleted ? 1 : 0, updatedAt];
}

function toCivilDate(text: string): CivilDate {
  const date = parseCivilDate(text);
  if (date === null) throw new RangeError(`SQLite holds a day that does not exist: ${text}`);
  return date;
}

function toClockTime(text: string): ClockTime {
  const time = parseClockTime(text);
  if (time === null) throw new RangeError(`SQLite holds a time that does not exist: ${text}`);
  return time;
}
