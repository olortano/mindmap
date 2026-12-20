/**
 * Copies the starter subjects from a mindmap-kb checkout into src/kb/starter/, byte for byte.
 * Reads the pinned commit, so uncommitted changes in the checkout do not matter.
 * Usage: node scripts/sync-starter-kb.ts [path to mindmap-kb, default ../mindmap-kb]
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const REPOSITORY = 'https://github.com/olortano/mindmap-kb';
const COMMIT = '5c81bc7eeccd93d351bda227d2c7770d2cff51e5';
const SUBJECTS = ['subjects/microeconomics', 'subjects/statistics'];

const project = join(import.meta.dirname, '..');
const target = join(project, 'src/kb/starter');
const checkout = resolve(process.argv[2] ?? join(project, '../mindmap-kb'));

function git(...args: string[]): Buffer {
  const { status, stdout, stderr, error } = spawnSync('git', ['-C', checkout, ...args]);
  if (error) throw error;
  if (status !== 0) throw new Error(`git ${args.join(' ')} failed in ${checkout}: ${stderr}`);
  return stdout;
}

// Everything is read before the old copy is deleted, so a missing commit does not cost that copy.
const files = SUBJECTS.flatMap((subject) => {
  const paths = git('ls-tree', '-r', '-z', '--name-only', COMMIT, '--', `${subject}/`)
    .toString()
    .split('\0')
    .filter((path) => path !== '');
  if (paths.length === 0) throw new Error(`${subject} does not exist in commit ${COMMIT}`);
  return paths.map((path) => ({
    path: join(target, path.slice('subjects/'.length)),
    content: git('cat-file', 'blob', `${COMMIT}:${path}`),
  }));
});

const readme = `# Starter knowledge base

Copied unchanged from mindmap-kb. Do not edit these files here: change them in mindmap-kb, then
update \`COMMIT\` in \`scripts/sync-starter-kb.ts\` and run that script.

- Source: ${REPOSITORY}
- Commit: ${COMMIT}
- License: [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/)
`;

rmSync(target, { recursive: true, force: true });
for (const { path, content } of [...files, { path: join(target, 'README.md'), content: readme }]) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
console.log(`Copied ${files.length} files from ${COMMIT} to ${target}`);
