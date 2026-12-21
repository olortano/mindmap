import { BaseDirectory, mkdir, writeTextFile } from '@tauri-apps/plugin-fs';
import type { KbFile } from '../domain/kb-contrib/kb-file';

const FOLDER = 'kb/contributions';
const baseDir = BaseDirectory.AppData;

/**
 * Writes a finished contribution to a new folder, with the same paths as in mindmap-kb. Fails when
 * the folder exists, so files of an earlier contribution cannot get into this one.
 *
 * `subject.json` and `glossary.json` are whole files built from the subject in the app. When
 * mindmap-kb has changed since, they have to be merged: copied over, they would undo that change.
 */
export async function writeContribution(name: string, files: readonly KbFile[]): Promise<void> {
  const root = `${FOLDER}/${name}`;
  await mkdir(FOLDER, { baseDir, recursive: true });
  await mkdir(root, { baseDir });
  for (const { path, text } of files) {
    const target = `${root}/${path}`;
    await mkdir(target.slice(0, target.lastIndexOf('/')), { baseDir, recursive: true });
    await writeTextFile(target, text, { baseDir });
  }
}
