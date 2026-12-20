import Database from '@tauri-apps/plugin-sql';

export interface LocalDatabase {
  select<T>(query: string, values?: unknown[]): Promise<T>;
  execute(query: string, values?: unknown[]): Promise<unknown>;
}

/** Opens the on-device SQLite file. The Rust shell applies pending migrations first. */
export function openDatabase(): Promise<LocalDatabase> {
  return Database.load('sqlite:mindmap.db');
}

export async function readSchemaVersion(database: LocalDatabase): Promise<number> {
  const rows = await database.select<{ version: number }[]>(
    'SELECT max(version) AS version FROM _sqlx_migrations WHERE success',
  );
  return rows[0]?.version ?? 0;
}
