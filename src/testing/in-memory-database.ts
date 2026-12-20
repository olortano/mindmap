import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { LocalDatabase } from '../storage/database';

const MIGRATIONS = new URL('../../src-tauri/migrations/', import.meta.url);

/**
 * Runs the shipped migrations on a real SQLite engine, without Tauri. `after` maps a migration file
 * to SQL that runs right after it, to fill an older schema before the later migrations.
 */
export function inMemoryDatabase(after: Readonly<Record<string, string>> = {}): LocalDatabase {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).sort()) {
    sqlite.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
    sqlite.exec(after[file] ?? '');
  }
  return {
    select: async <T>(query: string, values: unknown[] = []) =>
      sqlite.prepare(query).all(...(values as SQLInputValue[])) as T,
    execute: async (query, values = []) =>
      sqlite.prepare(query).run(...(values as SQLInputValue[])),
  };
}
