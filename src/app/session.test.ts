import { expect, it } from 'vitest';
import { inMemoryDatabase } from '../testing/in-memory-database';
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
