import { expect, it } from 'vitest';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { sampleSubject } from '../testing/sample-subject';
import type { LocalDatabase } from './database';
import { readSubjects, saveStarterSubjects } from './subjects';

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
