import { beforeEach, describe, expect, it } from 'vitest';
import { decode } from '../domain/decoding/decoder';
import { openTest } from '../domain/open-test/decode-open-test';
import type { OpenTest } from '../domain/open-test/open-test';
import { inMemoryDatabase } from '../testing/in-memory-database';
import {
  openTestId,
  sampleAnswer,
  sampleOpenTest,
  sampleQuestion,
} from '../testing/sample-open-tests';
import type { LocalDatabase } from './database';
import { importOpenTest, readOpenTests, saveOpenTest } from './open-tests';

const LAST_TIME = 253_402_300_799_999;
const API_KEY = `sk-proj-${'Ab1'.repeat(12)}`;

let database: LocalDatabase;
beforeEach(() => {
  database = inMemoryDatabase();
});

const counts = () =>
  Promise.all(
    ['open_tests', 'open_test_answers'].map(
      async (table) => (await database.select<object[]>(`SELECT * FROM ${table}`)).length,
    ),
  );

/** Past the decoder, to see what SQLite itself does. */
const insert = (test: OpenTest, answers: string = JSON.stringify(test.answers)) =>
  database.execute('INSERT INTO finished_open_tests VALUES (?, ?, ?, ?, ?, ?, ?)', [
    test.id,
    test.subjectId,
    test.locale,
    test.madeBy,
    test.startedAt,
    test.finishedAt,
    answers,
  ]);

describe('finished tests', () => {
  it('start empty', async () => {
    expect(await readOpenTests(database)).toEqual([]);
  });

  it('read back every field, the newest first', async () => {
    const tests = [
      sampleOpenTest(3, { finishedAt: LAST_TIME, subjectId: 'optics', locale: 'en' }),
      sampleOpenTest(1, { madeBy: 'device' }),
      sampleOpenTest(2),
      sampleOpenTest(4, { startedAt: 0, finishedAt: 0 }),
    ];
    for (const test of tests.toReversed()) {
      expect(await saveOpenTest(database, test)).toEqual(test);
    }
    expect(await readOpenTests(database)).toEqual(tests);
  });

  it('keep the order of more than ten answers', async () => {
    const answers = Array.from({ length: 12 }, (_, index) =>
      sampleAnswer({ text: `odpowiedź ${index}` }),
    );
    await saveOpenTest(database, sampleOpenTest(1, { answers }));
    expect((await readOpenTests(database))[0]?.answers).toEqual(answers);
  });

  it('are saved by one statement, and a second time changes nothing', async () => {
    let statements = 0;
    const counting: LocalDatabase = {
      ...database,
      execute: (query, values) => {
        statements += 1;
        return database.execute(query, values);
      },
    };
    await saveOpenTest(counting, sampleOpenTest());
    expect(statements).toBe(1);
    await saveOpenTest(database, sampleOpenTest());
    await importOpenTest(database, sampleOpenTest(1, { answers: [sampleAnswer()] }));
    expect(await readOpenTests(database)).toEqual([sampleOpenTest()]);
  });

  it('are saved whole or not at all', async () => {
    const [good, ...others] = sampleOpenTest().answers;
    const broken = { ...good, grade: { by: 'model', score: 101, right: [], missing: [] } };
    await expect(
      insert(sampleOpenTest(), JSON.stringify([good, ...others, broken])),
    ).rejects.toThrow('constraint failed');
    expect(await counts()).toEqual([0, 0]);
  });

  it('go with their answers when they are deleted, and only they', async () => {
    await saveOpenTest(database, sampleOpenTest(1));
    await saveOpenTest(database, sampleOpenTest(2));
    expect(await counts()).toEqual([2, 6]);
    await database.execute('DELETE FROM open_tests WHERE id = ?', [openTestId(1)]);
    expect(await readOpenTests(database)).toEqual([sampleOpenTest(2)]);
    expect(await counts()).toEqual([1, 3]);
  });

  it('are refused before anything is written when a rule is broken', async () => {
    await expect(saveOpenTest(database, sampleOpenTest(1, { answers: [] }))).rejects.toThrow(
      'answers: out-of-range',
    );
    expect(await counts()).toEqual([0, 0]);
  });

  it('are kept without a pasted API key', async () => {
    const secret = `x ${API_KEY}`;
    const answers = [
      sampleAnswer({
        question: { about: secret, text: secret, reference: secret, terms: [secret] },
        text: secret,
        grade: { by: 'model', score: 1, right: [secret], missing: [secret] },
      }),
    ];
    const saved = await saveOpenTest(database, sampleOpenTest(1, { answers }));
    expect(JSON.stringify(saved).split('x [REDACTED]')).toHaveLength(8);
    expect(await readOpenTests(database)).toEqual([saved]);
    const rows = await database.select('SELECT * FROM open_test_answers');
    expect(JSON.stringify(rows)).not.toContain('Ab1');
  });
});

describe('SQLite', () => {
  it.each([
    'UPDATE open_tests SET id = NULL',
    "UPDATE open_tests SET locale = 'de'",
    "UPDATE open_tests SET made_by = 'friend'",
    'UPDATE open_tests SET started_at = -1',
    'UPDATE open_tests SET started_at = 0.5',
    'UPDATE open_tests SET finished_at = started_at - 1',
    `UPDATE open_tests SET finished_at = ${LAST_TIME + 1}`,
    "UPDATE open_test_answers SET test_id = 'other'",
    'UPDATE open_test_answers SET position = -1 WHERE position = 0',
    'UPDATE open_test_answers SET position = 0',
    "UPDATE open_test_answers SET about = ' '",
    "UPDATE open_test_answers SET question = ' '",
    "UPDATE open_test_answers SET reference = ''",
    "UPDATE open_test_answers SET terms = '{}'",
    "UPDATE open_test_answers SET terms = 'x'",
    'UPDATE open_test_answers SET answer = NULL',
    "UPDATE open_test_answers SET verdict = 'perfect' WHERE position = 1",
    'UPDATE open_test_answers SET verdict = NULL WHERE position = 1',
    "UPDATE open_test_answers SET verdict = 'correct' WHERE position = 0",
    'UPDATE open_test_answers SET score = 101 WHERE position = 0',
    'UPDATE open_test_answers SET score = NULL WHERE position = 0',
    "UPDATE open_test_answers SET strengths = NULL, gaps = '[]' WHERE position = 0",
    'UPDATE open_test_answers SET gaps = NULL WHERE position = 0',
    "UPDATE open_test_answers SET strengths = 'x' WHERE position = 0",
    "UPDATE open_test_answers SET gaps = '{}' WHERE position = 0",
    "UPDATE open_test_answers SET strengths = '[]' WHERE position = 1",
    "UPDATE open_test_answers SET answer = ' ' WHERE position = 0",
  ])('refuses %s', async (statement) => {
    await saveOpenTest(database, sampleOpenTest());
    await expect(database.execute(statement)).rejects.toThrow(/constraint failed|cannot store/);
  });

  it('accepts everything that the decoder of an import accepts', async () => {
    const texts = [
      '\u0000',
      '\u0000a',
      'a\u0000b',
      '\u200B',
      '\u00A0',
      '\n',
      "'; DROP TABLE x; --",
    ];
    let accepted = 0;
    for (const text of [...texts, '"', '\\u0000', '🚀', ' ', '']) {
      const changes = [
        sampleAnswer({ text }),
        sampleAnswer({ text, grade: { by: 'self', verdict: 'correct' } }),
        sampleAnswer({ grade: { by: 'model', score: 0, right: [text], missing: [text] } }),
        ...(['about', 'text', 'reference'] as const).map((field) =>
          sampleAnswer({ question: sampleQuestion({ [field]: text }) }),
        ),
        sampleAnswer({ question: sampleQuestion({ terms: [text] }) }),
      ];
      for (const [index, answer] of changes.entries()) {
        const result = decode(openTest, sampleOpenTest(index, { answers: [answer] }));
        if (!result.ok) continue;
        accepted += 1;
        await importOpenTest(database, result.value);
        expect(await readOpenTests(database)).toEqual([result.value]);
        await database.execute('DELETE FROM open_tests');
      }
    }
    expect(accepted).toBeGreaterThan(50);
  });
});

it('reports a damaged file without its content', async () => {
  await saveOpenTest(database, sampleOpenTest());
  await database.execute('UPDATE open_tests SET subject_id = ?', [`${API_KEY} x`]);
  const failure = await readOpenTests(database).then(String, String);
  expect(failure).toBe('RangeError: SQLite holds a broken open test: subjectId: bad-format');
});
