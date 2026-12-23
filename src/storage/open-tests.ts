import { copyKnownFields, decode } from '../domain/decoding/decoder';
import { parseJson } from '../domain/decoding/json';
import { openTest } from '../domain/open-test/decode-open-test';
import type { OpenTest } from '../domain/open-test/open-test';
import type { LocalDatabase } from './database';
import { describeStored } from './study-sets';

interface TestRow {
  readonly id: string;
  readonly subject_id: string;
  readonly locale: string;
  readonly made_by: string;
  readonly started_at: number;
  readonly finished_at: number;
}

interface AnswerRow {
  readonly test_id: string;
  readonly about: string;
  readonly question: string;
  readonly reference: string;
  readonly terms: string;
  readonly answer: string;
  readonly verdict: string | null;
  readonly score: number | null;
  readonly strengths: string | null;
  readonly gaps: string | null;
}

// One statement, because the SQL plugin cannot hold a transaction. A saved test stays as it is.
const SAVE_TEST = `
  INSERT INTO finished_open_tests
    (id, subject_id, locale, made_by, started_at, finished_at, answers)
  VALUES (?, ?, ?, ?, ?, ?, ?)`;

/** The newest first. */
export async function readOpenTests(database: LocalDatabase): Promise<readonly OpenTest[]> {
  const tests = await database.select<TestRow[]>(
    'SELECT * FROM open_tests ORDER BY finished_at DESC, id',
  );
  const answers = await database.select<AnswerRow[]>(
    'SELECT * FROM open_test_answers ORDER BY test_id, position',
  );
  const answersOf = new Map<string, AnswerRow[]>(tests.map(({ id }) => [id, []]));
  for (const answer of answers) answersOf.get(answer.test_id)?.push(answer);
  return tests.map(({ id, subject_id, locale, made_by, started_at, finished_at }) => {
    const result = decode(openTest, {
      id,
      subjectId: subject_id,
      locale,
      madeBy: made_by,
      startedAt: started_at,
      finishedAt: finished_at,
      answers: answersOf.get(id)?.map(toAnswer),
    });
    if (result.ok) return result.value;
    throw new RangeError(`SQLite holds a broken open test: ${describeStored(result.problems)}`);
  });
}

/** Saves all of it or nothing. Returns it as saved, without API keys. */
export async function saveOpenTest(database: LocalDatabase, test: OpenTest): Promise<OpenTest> {
  const saved = copyKnownFields(openTest, test);
  const { id, subjectId, locale, madeBy, startedAt, finishedAt, answers } = saved;
  await database.execute(SAVE_TEST, [
    id,
    subjectId,
    locale,
    madeBy,
    startedAt,
    finishedAt,
    JSON.stringify(answers),
  ]);
  return saved;
}

/** A finished test never changes, so one that is here already stays. */
export async function importOpenTest(database: LocalDatabase, test: OpenTest): Promise<void> {
  await saveOpenTest(database, test);
}

function toAnswer(row: AnswerRow) {
  const { about, question, reference, terms, answer, verdict, score, strengths, gaps } = row;
  return {
    question: { about, text: question, reference, terms: parseJson(terms) },
    text: answer,
    grade:
      score === null
        ? { by: 'self', verdict }
        : { by: 'model', score, right: parseList(strengths), missing: parseList(gaps) },
  };
}

function parseList(json: string | null): unknown {
  return json === null ? null : parseJson(json);
}
