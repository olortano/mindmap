import { invoke } from '@tauri-apps/api/core';

/**
 * Asks the user for a file and reads its text on this device. The bytes stay in the Rust shell.
 * `readExtraction` and `readExtractionFailure` read what this resolves to and rejects with.
 */
export function extractDocument(): Promise<unknown> {
  return invoke('plugin:files|extract_document');
}

/**
 * Waits for a file dropped on the window and reads it like `extractDocument`. Resolves to null when
 * a newer call takes over. The page gets no drag events, so it cannot tell when a file is above it.
 */
export function extractDroppedDocument(): Promise<unknown> {
  return invoke('plugin:files|extract_dropped_document');
}
