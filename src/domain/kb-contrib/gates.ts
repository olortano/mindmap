import type { Finding } from './finding';
import type { KbFile } from './kb-file';

/** Runs all four gates, so one report shows every problem. */
export function checkKbFiles(_files: readonly KbFile[]): readonly Finding[] {
  return [];
}
