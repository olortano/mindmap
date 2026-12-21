import type { FormulaErrorCode } from '../exercises/formula';

export type FindingCode =
  | SchemaCode
  | ReferenceCode
  | FormulaErrorCode
  | 'unused-parameter'
  | PrivateDataCode
  | TextOnlyCode;

/** What can be wrong with one value of a document. */
export const SCHEMA_CODES = [
  'missing',
  'unknown-field',
  'wrong-type',
  'unsupported-version',
  'unknown-option',
  'blank',
  'too-long',
  'empty-list',
  'too-many',
  'bad-id',
  'bad-name',
  /** The source note is blank, a placeholder such as TODO, or names lecture slides. */
  'bad-source',
  'bad-url',
  'not-integer',
  'not-positive',
  'max-not-above-min',
  'step-misses-max',
  'tolerance-too-large',
] as const;
export type SchemaCode = (typeof SCHEMA_CODES)[number];

/** What can be wrong between files, or between two parts of one. */
export type ReferenceCode =
  | 'empty-contribution'
  | 'not-json'
  | 'unexpected-location'
  | 'id-not-file-name'
  | 'duplicate'
  | 'unknown-reference'
  | 'not-one-root'
  | 'own-ancestor'
  | 'reserved-name'
  | 'placeholder-in-title'
  | 'malformed-placeholder'
  | 'undeclared-placeholder'
  | 'missing-placeholder';

export type PrivateDataCode = 'email' | 'phone' | 'lecturer' | 'secret';

export type TextOnlyCode =
  | 'forbidden-format'
  | 'too-large'
  | 'not-utf8'
  | 'control-character'
  | 'renamed-pdf'
  | 'embedded-file';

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
