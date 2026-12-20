import {
  type ImportPreview,
  type Problem,
  parseSnapshot,
  previewImport,
  type Snapshot,
  serializeSnapshot,
} from '../domain/snapshot/snapshot';
import { saveTextFile } from '../files/save-text-file';
import type { LocalDatabase } from '../storage/database';
import { readSnapshot } from '../storage/snapshot';
import { localDate } from './when';

export type ExportState = 'idle' | 'saving' | 'saved' | 'failed';

export type ImportState =
  | { readonly status: 'idle' }
  | {
      readonly status: 'rejected';
      readonly fileName: string;
      readonly problems: readonly Problem[];
    }
  | {
      /** `ready` waits for the user's decision; `importing` is after they confirmed. */
      readonly status: 'ready' | 'importing';
      readonly fileName: string;
      readonly snapshot: Snapshot;
      readonly preview: ImportPreview;
    }
  | { readonly status: 'done' }
  | { readonly status: 'failed'; readonly during: 'check' | 'import' };

/** Resolves to `idle` when the user cancels the save dialog. */
export async function exportData(database: LocalDatabase, now: number): Promise<ExportState> {
  const text = serializeSnapshot(await readSnapshot(database, now));
  const saved = await saveTextFile(`mindmap-${localDate(now)}.json`, text);
  return saved ? 'saved' : 'idle';
}

/** Reads the file and works out what it would change. Writes nothing. */
export async function checkImport(
  database: LocalDatabase,
  file: File,
  now: number,
): Promise<ImportState> {
  const parsed = parseSnapshot(await file.text());
  if (!parsed.ok) return { status: 'rejected', fileName: file.name, problems: parsed.problems };
  return {
    status: 'ready',
    fileName: file.name,
    snapshot: parsed.snapshot,
    preview: previewImport(await readSnapshot(database, now), parsed.snapshot),
  };
}
