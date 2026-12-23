/**
 * Proves the guardrails still bite: plants one violation at a time in a copy of the project and
 * requires the matching tool to fail with an error that names the fix. Pass `--verbose` to print
 * each tool's output.
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const TOOLS = {
  biome: ['node_modules/@biomejs/biome/bin/biome', 'lint', '--colors=off', 'src'],
  imports: [
    'node_modules/dependency-cruiser/bin/dependency-cruiser.mjs',
    'src',
    '--output-type',
    'err-long',
  ],
  i18n: ['scripts/check-i18n.ts'],
  theme: ['scripts/check-theme.ts'],
} as const;

interface Violation {
  readonly name: string;
  readonly tool: keyof typeof TOOLS;
  readonly file: string;
  /** New file content, or an edit of the existing content. */
  readonly content: string | ((original: string) => string);
  /** Text the error must contain: which rule fired and how to fix the cause. */
  readonly expected: readonly string[];
}

const withCatalog = (edit: (catalog: Record<string, string>) => void) => (original: string) => {
  const catalog = JSON.parse(original);
  edit(catalog);
  return JSON.stringify(catalog, null, 2);
};

const VIOLATIONS: readonly Violation[] = [
  {
    name: 'fetch in src/domain/',
    tool: 'biome',
    file: 'src/domain/mastery/violation.ts',
    content: "export const load = () => fetch('https://example.com');\n",
    expected: ['noRestrictedGlobals', 'Fix: move the network call to src/ai/'],
  },
  {
    name: 'fetch in src/app/',
    tool: 'biome',
    file: 'src/app/violation.ts',
    content: "export const load = () => fetch('https://example.com');\n",
    expected: ['noRestrictedGlobals', 'Fix: move the network call to src/ai/'],
  },
  {
    name: 'eval in src/domain/',
    tool: 'biome',
    file: 'src/domain/exercises/violation.ts',
    content: 'export const run = (code: string): unknown => eval(code);\n',
    expected: ['noRestrictedGlobals', 'Fix: parse the input as data'],
  },
  {
    name: 'new Function in src/domain/',
    tool: 'biome',
    file: 'src/domain/exercises/violation.ts',
    content: 'export const run = (code: string): unknown => new Function(code);\n',
    expected: ['noRestrictedGlobals', 'Fix: parse the input as data'],
  },
  {
    name: 'globalThis.fetch in src/kb/',
    tool: 'biome',
    file: 'src/kb/violation.ts',
    content: "export const load = () => globalThis.fetch('https://example.com');\n",
    expected: ['noRestrictedGlobals', 'Fix: use the API by its own name'],
  },
  {
    name: 'current time in src/domain/',
    tool: 'biome',
    file: 'src/domain/fsrs/violation.ts',
    content: 'export const now = () => Date.now();\n',
    expected: ['noRestrictedGlobals', 'Fix: add a `now: number` parameter'],
  },
  {
    name: 'Math.random in src/domain/',
    tool: 'biome',
    file: 'src/domain/exercises/violation.ts',
    content: 'export const pick = () => Math.random();\n',
    expected: ['plugin', 'Fix: add a `random: () => number` parameter'],
  },
  {
    name: 'localStorage in src/secrets/',
    tool: 'biome',
    file: 'src/secrets/violation.ts',
    content: "export const save = (key: string) => localStorage.setItem('key', key);\n",
    expected: ['noRestrictedGlobals', 'Fix: keep API keys in src/secrets/keychain.ts'],
  },
  {
    name: 'sessionStorage in src/secrets/',
    tool: 'biome',
    file: 'src/secrets/violation.ts',
    content: "export const save = (key: string) => sessionStorage.setItem('key', key);\n",
    expected: ['noRestrictedGlobals', 'Fix: keep API keys in src/secrets/keychain.ts'],
  },
  {
    name: 'document.cookie in src/secrets/',
    tool: 'biome',
    file: 'src/secrets/violation.ts',
    content: 'export const read = () => document.cookie;\n',
    expected: ['plugin', 'Fix: keep API keys in src/secrets/keychain.ts'],
  },
  {
    name: 'API key unwrapped in src/app/',
    tool: 'biome',
    file: 'src/app/violation.ts',
    content:
      "import type { ApiKeySecret } from '../secrets/api-key-secret';\nexport const show = (secret: ApiKeySecret) => secret.revealApiKey();\n",
    expected: ['plugin', 'Fix: pass the ApiKeySecret itself'],
  },
  {
    name: 'src/storage/ imported in src/kb/',
    tool: 'imports',
    file: 'src/kb/violation.ts',
    content: "export { readSetting } from '../storage/settings';\n",
    expected: ['kb-imports', 'Fix: user data and API keys must not reach KB exports'],
  },
  {
    name: 'src/secrets/ type imported in src/kb/',
    tool: 'imports',
    file: 'src/kb/violation.ts',
    content: "export type { ApiKeySecret } from '../secrets/api-key-secret';\n",
    expected: ['kb-imports', 'Fix: user data and API keys must not reach KB exports'],
  },
  {
    name: 'src/ai/ imported in src/kb/',
    tool: 'imports',
    file: 'src/kb/violation.ts',
    content: "export { askModel } from '../ai/ask-model';\n",
    expected: ['kb-imports', 'Fix: user data and API keys must not reach KB exports'],
  },
  {
    name: 'src/secrets/ imported in src/domain/',
    tool: 'imports',
    file: 'src/domain/tutor/violation.ts',
    content: "export { getApiKey } from '../../secrets/keychain';\n",
    expected: ['domain-imports', 'Fix: keep src/domain/ pure'],
  },
  {
    name: 'src/secrets/ type imported in src/domain/',
    tool: 'imports',
    file: 'src/domain/tutor/violation.ts',
    content: "export type { ApiKeySecret } from '../../secrets/api-key-secret';\n",
    expected: ['domain-imports', 'Fix: keep src/domain/ pure'],
  },
  {
    name: 'src/ai/ imported in src/domain/',
    tool: 'imports',
    file: 'src/domain/tutor/violation.ts',
    content: "export { askModel } from '../../ai/ask-model';\n",
    expected: ['domain-imports', 'Fix: keep src/domain/ pure'],
  },
  {
    name: 'src/secrets/ imported in src/storage/',
    tool: 'imports',
    file: 'src/storage/violation.ts',
    content: "export { getApiKey } from '../secrets/keychain';\n",
    expected: ['storage-imports', 'Fix: src/storage/ only talks to the local SQLite file'],
  },
  {
    name: 'SQL plugin imported in src/kb/',
    tool: 'imports',
    file: 'src/kb/violation.ts',
    content: "export { default } from '@tauri-apps/plugin-sql';\n",
    expected: ['kb-imports', 'Fix: user data and API keys must not reach KB exports'],
  },
  {
    name: 'src/storage/ imported in src/files/',
    tool: 'imports',
    file: 'src/files/violation.ts',
    content: "export { readSetting } from '../storage/settings';\n",
    expected: ['files-imports', 'Fix: src/files/ only talks to the native file dialogs'],
  },
  {
    name: 'src/files/ imported in src/kb/',
    tool: 'imports',
    file: 'src/kb/violation.ts',
    content: "export { saveTextFile } from '../files/save-text-file';\n",
    expected: ['kb-imports', 'Fix: user data and API keys must not reach KB exports'],
  },
  {
    name: 'deadlines imported in src/kb/',
    tool: 'imports',
    file: 'src/kb/violation.ts',
    content: "export type { OrganizerEntry } from '../domain/organizer/entry';\n",
    expected: ['student-data-in-kb', 'Fix: keep them in src/storage/'],
  },
  {
    name: 'deadlines reached from src/kb/ through the export format',
    tool: 'imports',
    file: 'src/kb/violation.ts',
    content: "export type { Snapshot } from '../domain/snapshot/snapshot';\n",
    expected: ['student-data-in-kb', 'Fix: keep them in src/storage/'],
  },
  {
    name: 'tutor conversations imported in src/kb/',
    tool: 'imports',
    file: 'src/kb/violation.ts',
    content: "export type { TutorThread } from '../domain/tutor/thread';\n",
    expected: ['student-data-in-kb', 'Fix: keep them in src/storage/'],
  },
  {
    name: 'answers of tests imported in src/kb/',
    tool: 'imports',
    file: 'src/kb/violation.ts',
    content: "export type { OpenTest } from '../domain/open-test/open-test';\n",
    expected: ['student-data-in-kb', 'Fix: keep them in src/storage/'],
  },
  {
    name: 'src/storage/ imported in src/domain/kb-contrib/',
    tool: 'imports',
    file: 'src/domain/kb-contrib/violation.ts',
    content: "export { readSetting } from '../../storage/settings';\n",
    expected: ['private-layer-in-kb', 'domain-imports', 'Fix: have src/app/ or src/github/ pass'],
  },
  {
    name: 'src/secrets/ imported in src/domain/kb-contrib/',
    tool: 'imports',
    file: 'src/domain/kb-contrib/violation.ts',
    content: "export { getApiKey } from '../../secrets/keychain';\n",
    expected: ['private-layer-in-kb', 'domain-imports', 'Fix: have src/app/ or src/github/ pass'],
  },
  {
    name: 'src/ai/ imported in src/domain/kb-contrib/',
    tool: 'imports',
    file: 'src/domain/kb-contrib/violation.ts',
    content: "export { askModel } from '../../ai/ask-model';\n",
    expected: ['private-layer-in-kb', 'domain-imports', 'Fix: have src/app/ or src/github/ pass'],
  },
  {
    name: 'the keychain reached from src/domain/kb-contrib/ through another module',
    tool: 'imports',
    file: 'src/domain/decoding/decoder.ts',
    content: (original) => `${original}\nexport { getApiKey } from '../../secrets/keychain';\n`,
    expected: [
      'private-layer-in-kb: src/domain/kb-contrib/',
      'Fix: have src/app/ or src/github/ pass',
    ],
  },
  {
    name: 'deadlines imported in src/domain/kb-contrib/',
    tool: 'imports',
    file: 'src/domain/kb-contrib/violation.ts',
    content: "export type { OrganizerEntry } from '../organizer/entry';\n",
    expected: ['student-data-in-kb', 'Fix: keep them in src/storage/'],
  },
  {
    name: 'flashcards imported in src/domain/kb-contrib/',
    tool: 'imports',
    file: 'src/domain/kb-contrib/violation.ts',
    content: "export type { Flashcard } from '../kb-intake/study-set';\n",
    expected: ['course-material-in-kb', 'Fix: have src/app/ call studySetContribution'],
  },
  {
    name: 'course material imported in src/kb/',
    tool: 'imports',
    file: 'src/kb/violation.ts',
    content: "export type { SourceDocument } from '../domain/kb-intake/source-document';\n",
    expected: ['course-material-in-kb', 'Fix: have src/app/ call studySetContribution'],
  },
  {
    name: 'course material reached from src/kb/ through another module',
    tool: 'imports',
    file: 'src/domain/decoding/decoder.ts',
    content: (original) =>
      `${original}\nexport type { SourceDocument } from '../kb-intake/source-document';\n`,
    expected: [
      'course-material-in-kb: src/kb/',
      'course-material-in-kb: src/domain/kb-contrib/',
      'Fix: have src/app/ call studySetContribution',
    ],
  },
  ...(
    [
      ['storage', "export { readStudySets } from '../../storage/study-sets';\n"],
      ['secrets', "export { getApiKey } from '../../secrets/keychain';\n"],
      ['ai', "export { askModel } from '../../ai/ask-model';\n"],
      ['github', "export { signIn } from '../../github/sign-in';\n"],
    ] as const
  ).map(
    ([layer, content]): Violation => ({
      name: `src/${layer}/ imported in src/domain/kb-intake/`,
      tool: 'imports',
      file: 'src/domain/kb-intake/violation.ts',
      content,
      expected: ['domain-imports: src/domain/kb-intake/', 'Fix: keep src/domain/ pure'],
    }),
  ),
  {
    name: 'src/storage/ imported in src/github/',
    tool: 'imports',
    file: 'src/github/violation.ts',
    content: "export { readSetting } from '../storage/settings';\n",
    expected: ['github-imports', 'Fix: src/github/ only sends finished contributions'],
  },
  {
    name: 'HTTP plugin imported in src/app/',
    tool: 'imports',
    file: 'src/app/violation.ts',
    content: "export { fetch } from '@tauri-apps/plugin-http';\n",
    expected: ['ai-sdk-outside-ai', 'app-imports'],
  },
  {
    name: 'node:fs imported in src/domain/',
    tool: 'imports',
    file: 'src/domain/mastery/violation.ts',
    content: "export { readFileSync } from 'node:fs';\n",
    expected: ['domain-imports', 'Fix: keep src/domain/ pure'],
  },
  {
    name: '@tauri-apps/api imported in src/domain/',
    tool: 'imports',
    file: 'src/domain/mastery/violation.ts',
    content: "export { invoke } from '@tauri-apps/api/core';\n",
    expected: ['domain-imports', 'Fix: keep src/domain/ pure'],
  },
  {
    name: 'react imported in src/domain/',
    tool: 'imports',
    file: 'src/domain/mastery/violation.ts',
    content: "export { useState } from 'react';\n",
    expected: ['domain-imports', 'Fix: keep src/domain/ pure'],
  },
  {
    name: 'src/storage/ imported in src/layout/',
    tool: 'imports',
    file: 'src/layout/violation.ts',
    content: "export { readSetting } from '../storage/settings';\n",
    expected: ['layout-imports', 'Fix: src/layout/ only turns an Outline into coordinates'],
  },
  {
    name: 'elkjs imported in src/app/',
    tool: 'imports',
    file: 'src/app/violation.ts',
    content: "export { default } from 'elkjs/lib/elk.bundled.js';\n",
    expected: ['app-imports', 'Fix: src/app/ composes layers'],
  },
  {
    name: '@tauri-apps/api imported in src/ai/',
    tool: 'imports',
    file: 'src/ai/violation.ts',
    content: "export { invoke } from '@tauri-apps/api/core';\n",
    expected: ['ai-imports', 'Fix: src/ai/ receives its input as arguments'],
  },
  {
    name: '@tauri-apps/api imported in src/main.tsx',
    tool: 'imports',
    file: 'src/main.tsx',
    content: (original) => `import '@tauri-apps/api/core';\n${original}`,
    expected: ['app-imports', 'Fix: src/app/ composes layers'],
  },
  {
    name: 'AI SDK imported in src/app/',
    tool: 'imports',
    file: 'src/app/violation.ts',
    content: "export { default } from 'openai';\n",
    expected: ['ai-sdk-outside-ai', 'Fix: add a function to src/ai/'],
  },
  {
    name: 'missing pl key',
    tool: 'i18n',
    file: 'src/i18n/pl.json',
    content: withCatalog((catalog) => delete catalog['nav.settings']),
    expected: ['Missing key "nav.settings" in pl.json', 'Fix: add its Polish text'],
  },
  {
    name: 'extra pl key',
    tool: 'i18n',
    file: 'src/i18n/pl.json',
    content: withCatalog((catalog) => {
      catalog['app.extra'] = 'Nadmiar';
    }),
    expected: ['Extra key "app.extra" in pl.json', 'Fix: add its English text'],
  },
  {
    name: 'empty pl message',
    tool: 'i18n',
    file: 'src/i18n/pl.json',
    content: withCatalog((catalog) => {
      catalog['nav.settings'] = ' ';
    }),
    expected: ['Empty or non-text value for "nav.settings" in pl.json', 'Fix: write the message'],
  },
  {
    name: 'placeholder mismatch',
    tool: 'i18n',
    file: 'src/i18n/pl.json',
    content: withCatalog((catalog) => {
      catalog['cover.position'] = 'Opanowane: {{ile}}';
    }),
    expected: ['Placeholder mismatch for "cover.position"', 'Fix: use the same {{placeholders}}'],
  },
  {
    name: 'hex color in src/app/app.css',
    tool: 'theme',
    file: 'src/app/app.css',
    content: (original) => `${original}\nmain { color: #1f1d1a; }\n`,
    expected: ['Color literal "#1f1d1a"', 'Fix: use var(--osa-…)'],
  },
  {
    name: 'custom property without the --osa- prefix',
    tool: 'theme',
    file: 'src/app/tokens.css',
    content: (original) => `${original}\n:root { --accent: 1px; }\n`,
    expected: ['Custom property --accent', 'Fix: rename it to --osa-accent'],
  },
  {
    name: 'secondary text too faint in the dark theme',
    tool: 'theme',
    file: 'src/app/tokens.css',
    content: (original) => original.replace(/#C4BDB1/i, '#57524A'),
    expected: ['Contrast of --osa-text-secondary', 'in the dark theme, below 4.5', 'Fix: change'],
  },
  {
    name: 'decorative hairline around a button',
    tool: 'theme',
    file: 'src/app/app.css',
    content: (original) => `${original}\nbutton { border: 1px solid var(--osa-border-subtle); }\n`,
    expected: ['--osa-border-subtle styles a control', 'Fix: use var(--osa-border-default)'],
  },
];

const PROJECT_FILES = [
  'src',
  'scripts',
  'biome-plugins',
  'biome.json',
  'package.json',
  'tsconfig.json',
  '.dependency-cruiser.mjs',
  '.gitignore',
];

const verbose = process.argv.includes('--verbose');
const project = join(import.meta.dirname, '..');
const copy = mkdtempSync(join(tmpdir(), 'mindmap-guards-'));
const failures: string[] = [];

function run(tool: keyof typeof TOOLS): { status: number | null; output: string } {
  const result = spawnSync(process.execPath, TOOLS[tool], { cwd: copy, encoding: 'utf8' });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

/** Error text without line wrapping, so expectations do not depend on the terminal width. */
const unwrap = (output: string) => output.replace(/\s+/g, ' ');

try {
  for (const file of PROJECT_FILES) {
    cpSync(join(project, file), join(copy, file), { recursive: true });
  }
  symlinkSync(join(project, 'node_modules'), join(copy, 'node_modules'), 'dir');

  for (const tool of Object.keys(TOOLS) as (keyof typeof TOOLS)[]) {
    const { status, output } = run(tool);
    if (status !== 0) {
      failures.push(`${tool} must pass before a violation is planted, but it failed:\n${output}`);
    }
  }

  for (const { name, tool, file, content, expected } of VIOLATIONS) {
    const path = join(copy, file);
    const original = typeof content === 'string' ? null : readFileSync(path, 'utf8');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, typeof content === 'string' ? content : content(original ?? ''));
    const { status, output } = run(tool);
    if (original === null) rmSync(path);
    else writeFileSync(path, original);

    const missing = expected.filter((text) => !unwrap(output).includes(text));
    const caught = status !== 0 && missing.length === 0;
    console.log(`${caught ? 'caught' : 'MISSED'}  ${name} (${tool}, exit ${status})`);
    if (verbose) console.log(`${output.trim()}\n`);
    if (!caught) {
      failures.push(
        `"${name}" got exit ${status}; text not found: ${missing.join(' | ')}\n${output}`,
      );
    }
  }
} finally {
  rmSync(copy, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error(
    `\nA guardrail no longer works. Fix: repair the rule itself.\n\n${failures.join('\n')}`,
  );
  process.exitCode = 1;
}
