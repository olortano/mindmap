import { expect, it } from 'vitest';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { readSetting, readSingleKeys, saveSetting, saveSingleKeys } from './settings';

it('returns null for a setting that was never saved', async () => {
  expect(await readSetting(inMemoryDatabase(), 'locale')).toBeNull();
});

it('keeps the latest value of each setting', async () => {
  const database = inMemoryDatabase();
  await saveSetting(database, 'locale', 'pl');
  await saveSetting(database, 'theme', 'dark');
  await saveSetting(database, 'locale', 'en');
  expect(await readSetting(database, 'locale')).toBe('en');
  expect(await readSetting(database, 'theme')).toBe('dark');
});

it('keeps the choice about single-key shortcuts, and knows when there is none', async () => {
  const database = inMemoryDatabase();
  expect(await readSingleKeys(database)).toBeNull();
  await saveSingleKeys(database, false);
  expect(await readSingleKeys(database)).toBe(false);
  await saveSingleKeys(database, true);
  expect(await readSingleKeys(database)).toBe(true);
  await saveSetting(database, 'singleKeys', 'maybe');
  expect(await readSingleKeys(database)).toBeNull();
});
