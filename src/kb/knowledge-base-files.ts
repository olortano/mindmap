import { BaseDirectory, mkdir, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { type KnowledgeBase, parseKnowledgeBase, serializeKnowledgeBase } from './knowledge-base';

/** The only folder the app may read or write; see src-tauri/capabilities/main.json. */
const FOLDER = 'kb';

export async function loadKnowledgeBase(fileName: string): Promise<KnowledgeBase> {
  return parseKnowledgeBase(
    await readTextFile(`${FOLDER}/${fileName}`, { baseDir: BaseDirectory.AppData }),
  );
}

export async function exportKnowledgeBase(
  knowledgeBase: KnowledgeBase,
  fileName: string,
): Promise<void> {
  await mkdir(FOLDER, { baseDir: BaseDirectory.AppData, recursive: true });
  await writeTextFile(`${FOLDER}/${fileName}`, serializeKnowledgeBase(knowledgeBase), {
    baseDir: BaseDirectory.AppData,
  });
}
