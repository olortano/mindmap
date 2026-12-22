import type { Finding } from './finding';
import { checkFormulas } from './formula-gate';
import type { KbFile } from './kb-file';
import { maskPrivateData } from './personal-data';
import { checkPrivacy } from './privacy-gate';
import { checkSchema } from './schema-gate';
import { checkTextOnly } from './text-only-gate';

export function checkKbFiles(files: readonly KbFile[]): readonly Finding[] {
  const { findings, exercises } = checkSchema(files);
  return masked([
    ...findings,
    ...checkFormulas(exercises),
    ...checkPrivacy(files),
    ...checkTextOnly(files),
  ]);
}

export function masked(findings: readonly Finding[]): readonly Finding[] {
  return findings.map((finding) => ({
    ...finding,
    path: maskPrivateData(finding.path),
    detail: finding.detail === null ? null : maskPrivateData(finding.detail),
  }));
}
