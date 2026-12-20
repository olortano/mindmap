import type { LocalDatabase } from './database';

export async function readSetting(database: LocalDatabase, key: string): Promise<string | null> {
  const rows = await database.select<{ value: string }[]>(
    'SELECT value FROM settings WHERE key = ?',
    [key],
  );
  return rows[0]?.value ?? null;
}

export async function saveSetting(
  database: LocalDatabase,
  key: string,
  value: string,
): Promise<void> {
  await database.execute(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}
