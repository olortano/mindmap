import type { Finding } from './finding';
import { checkFormulas } from './formula-gate';
import type { KbFile } from './kb-file';
import { maskPrivateData } from './personal-data';
import { checkPrivacy } from './privacy-gate';
import { checkSchema } from './schema-gate';
import { checkTextOnly } from './text-only-gate';

/** Runs all four gates, so one report shows every problem. */
export function checkKbFiles(files: readonly KbFile[]): readonly Finding[] {
  const { findings, exercises } = checkSchema(files);
  return [
    ...findings,
    ...checkFormulas(exercises),
    ...checkPrivacy(files),
    ...checkTextOnly(files),
  ].map((finding) => ({
    ...finding,
    path: maskPrivateData(finding.path),
    detail: finding.detail === null ? null : maskPrivateData(finding.detail),
  }));
}
