import {
  type Decoder,
  integer,
  isRecord,
  list,
  object,
  oneOf,
  type Problem,
  refine,
  string,
} from '../decoding/decoder';
import { slug } from '../knowledge/decode-subject';
import { withoutApiKeys } from '../redaction/redact-api-keys';
import { timestamp, UUID } from '../snapshot/fields';
import type { Grade, OpenAnswer, OpenQuestion, OpenTest } from './open-test';
import { VERDICTS } from './open-test';

// These rules are never looser than 0011_open_tests.sql, or an import would stop halfway.

const text = string(/\S/);

const modelGrade = object<Extract<Grade, { by: 'model' }>>({
  by: oneOf(['model']),
  score: integer((value) => value >= 0 && value <= 100),
  right: list(text),
  missing: list(text),
});
const selfGrade = object<Extract<Grade, { by: 'self' }>>({
  by: oneOf(['self']),
  verdict: oneOf(VERDICTS),
});
const grade: Decoder<Grade> = (value, path, problems) =>
  isRecord(value) && value.by === 'model'
    ? modelGrade(value, path, problems)
    : selfGrade(value, path, problems);

const answer = refine(
  object<OpenAnswer>({
    question: object<OpenQuestion>({ about: text, text, reference: text, terms: list(text) }),
    text: string(),
    grade,
  }),
  ({ text, grade }): Problem[] =>
    grade.by === 'model' && text.trim() === '' ? [{ path: 'text', code: 'missing' }] : [],
);

const test = refine(
  object<OpenTest>({
    id: string(new RegExp(`^${UUID}`)),
    subjectId: slug,
    locale: oneOf(['pl', 'en']),
    madeBy: oneOf(['device', 'model']),
    startedAt: timestamp,
    finishedAt: timestamp,
    answers: list(answer, { min: 1 }),
  }),
  ({ startedAt, finishedAt }): Problem[] =>
    finishedAt < startedAt ? [{ path: 'finishedAt', code: 'out-of-range' }] : [],
);

/** Takes API keys out of the texts first. An id with a key in it is then no id any more. */
export const openTest: Decoder<OpenTest> = (value, path, problems) =>
  test(withoutApiKeys(value), path, problems);
