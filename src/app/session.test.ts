import { expect, it } from 'vitest';
import { importTopic } from '../storage/course-topics';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { listed, sampleTopic } from '../testing/sample-topics';
import { readSavedData, saveTheme } from './session';
import { THEME_CHOICES } from './theme';

it.each(THEME_CHOICES)('keeps the theme choice "%s" for the next start', async (choice) => {
  const database = inMemoryDatabase();
  await saveTheme(database, 'dark');
  await saveTheme(database, choice);
  expect((await readSavedData(database)).theme).toBe(choice);
});

it('has no theme choice before the first one', async () => {
  expect((await readSavedData(inMemoryDatabase())).theme).toBeNull();
});

it('knows the topics of the classes, and their maps are not subjects', async () => {
  const database = inMemoryDatabase();
  await importTopic(database, sampleTopic());
  const { topics, subjects } = await readSavedData(database);
  expect(topics).toEqual([listed(sampleTopic())]);
  expect(subjects).toEqual([]);
});
