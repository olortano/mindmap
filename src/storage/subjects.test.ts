import { expect, it } from 'vitest';
import { newSubject } from '../domain/course/new-subject';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { sampleStudySet } from '../testing/sample-study-set';
import { sampleSubject } from '../testing/sample-subject';
import type { LocalDatabase } from './database';
import { saveStudySet } from './study-sets';
import { readSubjects, saveNewSubject, saveStarterSubjects } from './subjects';

async function writtenRows(database: LocalDatabase): Promise<number | undefined> {
  const rows = await database.select<{ total: number }[]>('SELECT total_changes() AS total');
  return rows[0]?.total;
}

it('replaces a stored subject only when the bundled version differs', async () => {
  const database = inMemoryDatabase();
  const physics = sampleSubject('physics');
  await saveStarterSubjects(database, [physics, sampleSubject('chemistry')]);
  expect(await writtenRows(database)).toBe(2);

  const updated = { ...physics, title: { pl: 'Fizyka 2', en: 'Physics 2' } };
  await saveStarterSubjects(database, [updated, sampleSubject('chemistry')]);
  expect(await writtenRows(database)).toBe(3);
  expect(await readSubjects(database)).toEqual([sampleSubject('chemistry'), updated]);
});

it('rejects stored content that is not a subject', async () => {
  const database = inMemoryDatabase();
  await database.execute("INSERT INTO subjects (id, content) VALUES ('physics', '{}')");
  await expect(readSubjects(database)).rejects.toThrow('title: missing');
});

it('has a schema that refuses content that is not JSON', async () => {
  await expect(
    inMemoryDatabase().execute("INSERT INTO subjects (id, content) VALUES ('physics', '{')"),
  ).rejects.toThrow('CHECK constraint failed');
});

it('saves a subject that the student made, and keeps it when the app starts again', async () => {
  const database = inMemoryDatabase();
  await saveStarterSubjects(database, [sampleSubject('physics')]);
  const own = newSubject('Fizyka', { pl: 'Opis', en: 'Description' }, ['physics']);
  await saveNewSubject(database, own);
  await saveStarterSubjects(database, [sampleSubject('physics')]);
  expect(await readSubjects(database)).toEqual([own, sampleSubject('physics')]);
});

it('refuses a new subject whose id is taken, and keeps the one that is there', async () => {
  const database = inMemoryDatabase();
  await saveStarterSubjects(database, [sampleSubject('physics')]);
  await saveStudySet(database, sampleStudySet('optics'));
  const named = (name: string) => newSubject(name, { pl: 'Opis', en: 'Description' }, []);
  await expect(saveNewSubject(database, named('Physics'))).rejects.toThrow(
    'UNIQUE constraint failed: subjects.id',
  );
  await expect(saveNewSubject(database, named('Optics'))).rejects.toThrow('is taken');
  await expect(saveNewSubject(database, named(' '))).rejects.toThrow('title.pl: bad-format');
  expect(await readSubjects(database)).toEqual([sampleSubject('physics')]);
});
