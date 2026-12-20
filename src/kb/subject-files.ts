import { BaseDirectory, mkdir, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import type { Subject } from '../domain/knowledge/subject';
import { parseSubject, serializeSubject } from './subject-json';

/** The only folder the webview may read or write; see src-tauri/capabilities/main.json. */
const FOLDER = 'kb';

export async function loadSubject(fileName: string): Promise<Subject> {
  return parseSubject(
    await readTextFile(`${FOLDER}/${fileName}`, { baseDir: BaseDirectory.AppData }),
  );
}

export async function exportSubject(subject: Subject, fileName: string): Promise<void> {
  await mkdir(FOLDER, { baseDir: BaseDirectory.AppData, recursive: true });
  await writeTextFile(`${FOLDER}/${fileName}`, serializeSubject(subject), {
    baseDir: BaseDirectory.AppData,
  });
}
