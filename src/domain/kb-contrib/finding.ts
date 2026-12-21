export type FindingCode = 'empty-contribution';

/** One reason why the CI of mindmap-kb would refuse the files. */
export interface Finding {
  /** 1 schema and references, 2 formulas, 3 personal data and secrets, 4 text only. */
  readonly gate: 1 | 2 | 3 | 4;
  readonly file: string;
  /** Where in the file, for example `sourceRef.note`. Empty for the whole file. */
  readonly path: string;
  readonly code: FindingCode;
  /** What the message needs to be useful, such as the values that break a formula. Personal data
   * and secrets are masked. */
  readonly detail: string | null;
}
