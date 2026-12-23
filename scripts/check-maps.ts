/**
 * Makes a map of every imported file in a copy of the app's database, and checks it against
 * docs/map-spec.md:
 *
 *     node scripts/check-maps.ts <copy of mindmap.db> [part of a file name] \
 *       [--list <items.json>] [--model <name> --url <address>]
 *
 * The maps, and a checklist that names the node for each line of the material, go to
 * `artifacts/maps/`. They hold the student's own files, so they never go into the repository.
 * `--list` adds items that a person picked: `{"<file name>": [[page, name, [phrases]]]}`. With
 * `--model` a server that speaks like OpenAI makes the maps, and gets the text of the files.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { runnerImport } from 'vite';

const PROJECT = join(import.meta.dirname, '..');
const OUTPUT = join(PROJECT, 'artifacts/maps');

/** `src/testing/map-check.ts`, which only Vite can load. */
interface MapCheckModule {
  checkMap(job: object): Promise<{
    readonly problems: number;
    readonly summary: string;
    readonly markdown: string;
    readonly set: object;
  }>;
}
interface FileRow {
  readonly subject: string;
  readonly title: string;
  readonly name: string;
  readonly format: string;
  readonly pages: string;
  readonly addedAt: number;
}

const {
  positionals: [path, part = ''],
  values: { model, url, list },
} = parseArgs({
  allowPositionals: true,
  options: { model: { type: 'string' }, url: { type: 'string' }, list: { type: 'string' } },
});
if (path === undefined || resolve(path).includes('/Library/Application Support/')) {
  console.error('Give the path of a copy of mindmap.db, not the database of the app itself.');
  process.exit(2);
}
if ((model === undefined) !== (url === undefined)) {
  console.error('--model and --url go together.');
  process.exit(2);
}
const items: Record<string, readonly unknown[]> =
  list === undefined ? {} : JSON.parse(readFileSync(list, 'utf8'));

const { module } = await runnerImport<MapCheckModule>(join(PROJECT, 'src/testing/map-check.ts'), {
  configFile: false,
  logLevel: 'error',
});
const rows = new DatabaseSync(path, { readOnly: true })
  .prepare(
    `SELECT subject_id AS subject, title, name, format, pages, added_at AS addedAt
     FROM topic_files JOIN course_topics ON id = topic_id ORDER BY added_at, subject_id, name`,
  )
  .all() as unknown as readonly FileRow[];
const wanted = rows.filter(({ name }) => name.includes(part));

mkdirSync(OUTPUT, { recursive: true });
let failures = 0;
for (const { subject, title, pages, ...file } of wanted) {
  const report = await module.checkMap({
    file: { ...file, pages: JSON.parse(pages) },
    title,
    settings:
      model === undefined || url === undefined ? null : { provider: 'custom', model, baseUrl: url },
    items: items[file.name] ?? [],
  });
  if (report.problems > 0) failures += 1;
  console.log(`${report.problems === 0 ? 'PASS' : 'FAIL'}  ${subject} | ${file.name}`);
  console.log(`      ${report.summary}`);
  const name = `${subject}--${file.name}.${model ?? 'device'}`.replace(/[^\p{L}\p{N}.-]+/gu, '_');
  writeFileSync(join(OUTPUT, `${name}.md`), report.markdown);
  writeFileSync(join(OUTPUT, `${name}.json`), JSON.stringify(report.set, null, 1));
}
console.log(`${wanted.length} files, ${failures} with problems. See ${OUTPUT}`);
process.exitCode = wanted.length > 0 && failures === 0 ? 0 : 1;
