import { BaseDirectory } from '@tauri-apps/plugin-fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { writeContribution } from './contribution-files';

const folders = new Set<string>();
const files = new Map<string, string>();

function createFolder(path: string, recursive: boolean): void {
  const parent = path.slice(0, Math.max(0, path.lastIndexOf('/')));
  if (recursive && parent !== '') createFolder(parent, true);
  if (!recursive && (folders.has(path) || !folders.has(parent))) throw new Error('mkdir failed');
  folders.add(path);
}

/** Behaves like the file system plugin. `mockIPC` hides the header that holds the path of a file. */
async function invoke(
  command: string,
  args: { path: string; options: { baseDir: number; recursive?: boolean } } | Uint8Array,
  options?: { headers: { path: string; options: string } },
): Promise<void> {
  if (command === 'plugin:fs|mkdir' && 'path' in args) {
    expect(args.options.baseDir).toBe(BaseDirectory.AppData);
    createFolder(args.path, args.options.recursive === true);
  } else if (command === 'plugin:fs|write_text_file' && args instanceof Uint8Array && options) {
    expect(JSON.parse(options.headers.options)).toEqual({ baseDir: BaseDirectory.AppData });
    const path = decodeURIComponent(options.headers.path);
    if (!folders.has(path.slice(0, path.lastIndexOf('/')))) throw new Error('no such folder');
    files.set(path, new TextDecoder().decode(args));
  } else {
    throw new Error(`unexpected ${command}`);
  }
}

beforeEach(() => {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  folders.clear();
  files.clear();
});

const contribution = [
  { path: 'subjects/physics/subject.json', text: '{ "id": "physics" }\n' },
  { path: 'subjects/physics/topics/energy.json', text: '{ "pl": "zażółć" }\n' },
];

it('writes every file under the path that it has in mindmap-kb', async () => {
  await writeContribution('energy-1', contribution);
  expect(Object.fromEntries(files)).toEqual({
    'kb/contributions/energy-1/subjects/physics/subject.json': '{ "id": "physics" }\n',
    'kb/contributions/energy-1/subjects/physics/topics/energy.json': '{ "pl": "zażółć" }\n',
  });
});

it('does not mix two contributions', async () => {
  await writeContribution('energy-1', contribution);
  await expect(writeContribution('energy-1', [])).rejects.toThrow('mkdir failed');
  await writeContribution('energy-2', contribution);
  expect(files.size).toBe(4);
});
