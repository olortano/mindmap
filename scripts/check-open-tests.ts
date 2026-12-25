/**
 * Makes open-ended tests from a copy of the app's database, and checks that the model wrote each
 * question about a part of the material. It does not judge whether a question is correct:
 *
 *     node scripts/check-open-tests.ts <copy of mindmap.db> [part of a subject id] \
 *       --model <name> --url <address> [--as-cloud] [--topic <part of its name>] \
 *       [--tests <how many in a row>]
 *
 * A server at the address that speaks like OpenAI gets the material and writes the questions. With
 * `--as-cloud` it gets the longer requests that the app sends to a provider in the cloud.
 * They go to `artifacts/open-tests/`, each with its passage, the specific thing it asks about and the
 * number of the reply that holds it. The replies go to a `.replies.json` file beside each list, and
 * the counts and the commit to `summary.md`. The folder holds the student's own files, so it never
 * goes into the repository.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { runnerImport } from 'vite';

const PROJECT = join(import.meta.dirname, '..');
const OUTPUT = join(PROJECT, 'artifacts/open-tests');

interface CheckedQuestion {
  readonly about: string;
  readonly question: string;
  readonly asksAbout: string;
  readonly problems: readonly string[];
  readonly reply: number | null;
}
interface CheckedTest {
  readonly questions: readonly CheckedQuestion[];
  readonly replies: readonly object[];
}
/** `src/testing/open-test-check.ts`, which only Vite can load. */
interface OpenTestCheckModule {
  subjectIds(database: object): Promise<readonly string[]>;
  checkTests(job: object): AsyncIterable<CheckedTest | string>;
}

const {
  positionals: [path, part = ''],
  values: { topic, tests, model, url, 'as-cloud': asCloud },
} = parseArgs({
  allowPositionals: true,
  options: {
    topic: { type: 'string' },
    tests: { type: 'string', default: '1' },
    model: { type: 'string' },
    url: { type: 'string' },
    'as-cloud': { type: 'boolean', default: false },
  },
});
if (path === undefined || resolve(path).includes('/Library/Application Support/')) {
  console.error('Give the path of a copy of mindmap.db, not the database of the app itself.');
  process.exit(2);
}
if (model === undefined || url === undefined) {
  console.error('Give --model and --url, because only a model writes the questions.');
  process.exit(2);
}

const { module } = await runnerImport<OpenTestCheckModule>(
  join(PROJECT, 'src/testing/open-test-check.ts'),
  { configFile: false, logLevel: 'error' },
);
const sqlite = new DatabaseSync(path, { readOnly: true });
const database = {
  select: async (query: string, values: SQLInputValue[] = []) =>
    sqlite.prepare(query).all(...values),
  execute: async () => {
    throw new Error('The check only reads');
  },
};
if (asCloud) {
  const cloud = 'https://api.openai.com/v1';
  const send = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const address = String(input);
    if (!address.startsWith(cloud)) throw new Error(`No request may go to ${address}`);
    return send(`${url}${address.slice(cloud.length)}`, init);
  };
}
const oneLine = (text: string) => text.replace(/\s+/g, ' ').replaceAll('|', '\\|').trim();

mkdirSync(OUTPUT, { recursive: true });
const wanted = (await module.subjectIds(database)).filter((id) => id.includes(part));
let failures = 0;
const counts: { readonly name: string; readonly questions: number }[] = [];
for (const subjectId of wanted) {
  const results = module.checkTests({
    database,
    subjectId,
    topic: topic ?? null,
    model,
    url,
    asCloud,
    tests: Number(tests),
  });
  let made = 0;
  for await (const result of results) {
    made += 1;
    const name = [subjectId, topic, model, made].filter(Boolean).join('--');
    if (typeof result === 'string') {
      failures += 1;
      console.log(`FAIL  ${name} | ${result}`);
      continue;
    }
    const { questions, replies } = result;
    counts.push({ name, questions: questions.length });
    const broken = questions.filter(({ problems }) => problems.length > 0);
    if (broken.length > 0) failures += 1;
    console.log(
      `${broken.length === 0 ? 'PASS' : 'FAIL'}  ${name} | ${questions.length} questions, ${broken.length} with problems`,
    );
    const rows = questions.map(({ about, question, asksAbout, problems, reply }, row) => {
      const cells = [
        `${row + 1}`,
        about,
        question,
        asksAbout,
        problems.join(', ') || 'ok',
        `${reply ?? 'none'}`,
      ];
      return `| ${cells.map(oneLine).join(' | ')} |`;
    });
    const table = [
      `# ${name}`,
      '',
      '| # | Passage | Question | The specific thing it asks about | Check | Written in reply |',
      '| --- | --- | --- | --- | --- | --- |',
      ...rows,
    ];
    const file = join(OUTPUT, name.replace(/[^\p{L}\p{N}.-]+/gu, '_'));
    writeFileSync(`${file}.md`, `${table.join('\n')}\n`);
    writeFileSync(`${file}.replies.json`, `${JSON.stringify(replies, null, 2)}\n`);
  }
}
const git = (...args: string[]) =>
  execFileSync('git', args, { cwd: PROJECT, encoding: 'utf8' }).trim();
const isChanged = git('status', '--porcelain', '--untracked-files=no') !== '';
const total = counts.reduce((sum, { questions }) => sum + questions, 0);
const summary = [
  `Commit: ${git('rev-parse', 'HEAD')}${isChanged ? ' with changes that are not committed' : ''}`,
  '',
  '| Test | Questions |',
  '| --- | --- |',
  ...counts.map(({ name, questions }) => `| ${name} | ${questions} |`),
  `| Total | ${total} |`,
];
writeFileSync(join(OUTPUT, 'summary.md'), `${summary.join('\n')}\n`);
console.log(`${total} questions in ${counts.length} tests`);
console.log(`${wanted.length} subjects, ${failures} tests with problems. See ${OUTPUT}`);
process.exitCode = wanted.length > 0 && failures === 0 ? 0 : 1;
