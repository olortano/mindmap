import type { IntakeDraft } from '../domain/kb-intake/intake-draft';

export type SaveState = 'idle' | 'saving' | 'saved' | 'failed';

export interface DraftSaves {
  readonly save: (draft: IntakeDraft) => void;
  /** Resolves when nothing waits and nothing is being written, whether or not it worked. */
  readonly finish: () => Promise<void>;
}

/**
 * Writes one version at a time. While one is being written, only the newest waits, so typing never
 * builds a queue and an older version cannot overwrite a newer one.
 */
export function draftSaves(
  write: (draft: IntakeDraft) => Promise<void>,
  report: (state: SaveState) => void,
): DraftSaves {
  let waiting: IntakeDraft | null = null;
  let writing: Promise<void> | null = null;

  async function writeAll() {
    let result: SaveState = 'saved';
    for (let next = waiting; next !== null; next = waiting) {
      waiting = null;
      try {
        await write(next);
        result = 'saved';
      } catch {
        // The error can quote the draft, so the log gets none of it.
        console.error('Saving the study set in progress failed');
        result = 'failed';
      }
    }
    writing = null;
    report(result);
  }

  return {
    save: (draft) => {
      waiting = draft;
      if (writing !== null) return;
      report('saving');
      writing = writeAll();
    },
    finish: async () => {
      while (writing !== null) await writing;
    },
  };
}
