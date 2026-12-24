/**
 * Makes open-ended tests from a copy of the app's database, and checks that each question asks about
 * something specific in the material:
 *
 *     node scripts/check-open-tests.ts <copy of mindmap.db> [part of a subject id] \
 *       [--topic <part of its name>] [--tests <how many in a row>] [--model <name> --url <address>]
 *
 * The questions, each with its passage and the specific thing it asks about, go to
 * `artifacts/open-tests/`, and the counts and the commit to `summary.md` there. The folder holds the
 * student's own files, so it never goes into the repository.
 * With `--model` a server that speaks like OpenAI makes the questions, and gets the material.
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
}
/** `src/testing/open-test-check.ts`, which only Vite can load. */
interface OpenTestCheckModule {
  subjectIds(database: object): Promise<readonly string[]>;
  checkTests(job: object): Promise<readonly (readonly CheckedQuestion[] | string)[]>;
}

const {
  positionals: [path, part = ''],
  values: { topic, tests, model, url },
} = parseArgs({
  allowPositionals: true,
  options: {
    topic: { type: 'string' },
    tests: { type: 'string', default: '1' },
    model: { type: 'string' },
    url: { type: 'string' },
  },
});
if (path === undefined || resolve(path).includes('/Library/Application Support/')) {
  console.error('Give the path of a copy of mindmap.db, not the database of the app itself.');
  process.exit(2);
}
if ((model === undefined) !== (url === undefined)) {
  console.error('--model and --url go together.');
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
const oneLine = (text: string) => text.replace(/\s+/g, ' ').replaceAll('|', '\\|').trim();

mkdirSync(OUTPUT, { recursive: true });
const wanted = (await module.subjectIds(database)).filter((id) => id.includes(part));
let failures = 0;
const counts: { readonly name: string; readonly questions: number }[] = [];
for (const subjectId of wanted) {
  const results = await module.checkTests({
    database,
    subjectId,
    topic: topic ?? null,
    settings:
      model === undefined || url === undefined ? null : { provider: 'custom', model, baseUrl: url },
    tests: Number(tests),
  });
  for (const [index, result] of results.entries()) {
    const name = [subjectId, topic, model ?? 'device', index + 1].filter(Boolean).join('--');
    if (typeof result === 'string') {
      failures += 1;
      console.log(`FAIL  ${name} | ${result}`);
      continue;
    }
    counts.push({ name, questions: result.length });
    const broken = result.filter(({ problems }) => problems.length > 0);
    if (broken.length > 0) failures += 1;
    console.log(
      `${broken.length === 0 ? 'PASS' : 'FAIL'}  ${name} | ${result.length} questions, ${broken.length} with problems`,
    );
    const rows = result.map(
      ({ about, question, asksAbout, problems }, row) =>
        `| ${[`${row + 1}`, about, question, asksAbout, problems.join(', ') || 'ok'].map(oneLine).join(' | ')} |`,
    );
    const table = [
      `# ${name}`,
      '',
      '| # | Passage | Question | The specific thing it asks about | Check |',
      '| --- | --- | --- | --- | --- |',
      ...rows,
    ];
    writeFileSync(
      join(OUTPUT, `${name.replace(/[^\p{L}\p{N}.-]+/gu, '_')}.md`),
      `${table.join('\n')}\n`,
    );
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
