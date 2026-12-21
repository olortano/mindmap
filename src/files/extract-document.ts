import { invoke } from '@tauri-apps/api/core';

/**
 * Asks the user for a file and reads its text on this device. The bytes stay in the Rust shell.
 * `readExtraction` and `readExtractionFailure` read what this resolves to and rejects with.
 */
export function extractDocument(): Promise<unknown> {
  return invoke('plugin:files|extract_document');
}
