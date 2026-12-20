import { readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { LocalDatabase } from '../storage/database';

const MIGRATION = new URL('../../src-tauri/migrations/0001_settings.sql', import.meta.url);

/** Runs the shipped migration on a real SQLite engine, without Tauri. */
export function inMemoryDatabase(): LocalDatabase {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(MIGRATION, 'utf8'));
  return {
    select: async <T>(query: string, values: unknown[] = []) =>
      sqlite.prepare(query).all(...(values as SQLInputValue[])) as T,
    execute: async (query, values = []) =>
      sqlite.prepare(query).run(...(values as SQLInputValue[])),
  };
}
