import { beforeEach, expect, it } from 'vitest';
import { parseCivilDate } from '../domain/calendar/civil-date';
import { createEntry, type OrganizerEntry } from '../domain/organizer/entry';
import type { LocalDatabase } from '../storage/database';
import { readOrganizer, saveOrganizerChange } from '../storage/organizer';
import { inMemoryDatabase } from '../testing/in-memory-database';
import {
  type EntryFields,
  type EntryPanel,
  type FormAction,
  submissionOf,
  updateForm,
} from './calendar-panel';

const NOW = Date.UTC(2026, 11, 20, 12);
const date = parseCivilDate('2026-12-25');
if (date === null) throw new Error('Expected a day');

const exam: OrganizerEntry = {
  ...createEntry(
    { subjectId: 'physics', kind: 'exam', note: 'fale', date, time: null, weight: 45 },
    'exam',
    NOW,
  ),
  isCompleted: true,
};
const other = createEntry(
  { subjectId: 'physics', kind: 'quiz', note: 'optyka', date, time: null, weight: 10 },
  'other',
  NOW,
);

let database: LocalDatabase;
beforeEach(async () => {
  database = inMemoryDatabase();
  for (const entry of [exam, other]) {
    await saveOrganizerChange(database, { type: 'save-entry', entry });
  }
});

/** Fills in the form, sends it and saves what comes out. */
async function send(open: FormAction, fields: Partial<EntryFields>): Promise<void> {
  const form = [open, { type: 'edit-entry', fields } as const].reduce<EntryPanel | null>(
    updateForm,
    null,
  );
  if (form === null) throw new Error('Expected the form');
  const { entries } = await readOrganizer(database);
  const submission = submissionOf(form, entries, NOW + 1);
  if (submission.type !== 'save-entry') throw new Error(`Not saved: ${submission.type}`);
  await saveOrganizerChange(database, submission);
}

async function savedEntry(id: string): Promise<OrganizerEntry> {
  const entry = (await readOrganizer(database)).entries.find((one) => one.id === id);
  if (entry === undefined) throw new Error(`Not in the database: ${id}`);
  return entry;
}
const editExam = async (fields: Partial<EntryFields>) =>
  send({ type: 'open-saved', entry: await savedEntry('exam') }, fields);

it('adds a group project without a subject', async () => {
  await send(
    { type: 'open-entry', id: 'new', date },
    { title: 'Raport', kind: 'project', time: '9:30', weight: '25' },
  );
  expect(
    await database.select('SELECT * FROM organizer_entries WHERE subject_id IS NULL'),
  ).toMatchObject([
    {
      id: 'new',
      kind: 'project',
      note: 'Raport',
      due_date: '2026-12-25',
      due_time: '09:30',
      weight: 25,
      is_completed: 0,
    },
  ]);
  expect(await savedEntry('exam')).toEqual(exam);
  expect(await savedEntry('other')).toEqual(other);
});

it('turns an exam into a project and back, still completed and beside the same others', async () => {
  await editExam({ kind: 'project' });
  expect(await savedEntry('exam')).toEqual({ ...exam, kind: 'project', updatedAt: NOW + 1 });
  await editExam({ kind: 'exam' });
  expect(await savedEntry('exam')).toEqual({ ...exam, updatedAt: NOW + 2 });
  expect(await savedEntry('other')).toEqual(other);
  expect((await readOrganizer(database)).entries).toHaveLength(2);
});

it('takes an entry away from its subject', async () => {
  await editExam({ subjectId: null });
  expect(await savedEntry('exam')).toEqual({ ...exam, subjectId: null, updatedAt: NOW + 1 });
});
