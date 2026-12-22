import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chunkCharacters, distill } from '../ai/distill';
import { checkKbFiles } from '../domain/kb-contrib/gates';
import { studySetContribution } from '../domain/kb-intake/check-study-set';
import { chunkDocument } from '../domain/kb-intake/chunks';
import {
  pastedTranscript,
  readExtraction,
  type SourceDocument,
} from '../domain/kb-intake/source-document';
import { parseSnapshot, serializeSnapshot } from '../domain/snapshot/snapshot';
import { keyAccountOf, type ProviderSettings } from '../domain/tutor/provider';
import { extractDocument } from '../files/extract-document';
import { writeContribution } from '../kb/contribution-files';
import { ApiKeySecret } from '../secrets/api-key-secret';
import { getApiKey, setApiKey } from '../secrets/keychain';
import type { LocalDatabase } from '../storage/database';
import { importSnapshot, readSnapshot } from '../storage/snapshot';
import { readStudySets, saveStudySet } from '../storage/study-sets';
import { GITHUB_TOKEN, piecesIn, recordConsole } from './github-harness';
import { inMemoryDatabase } from './in-memory-database';
import { divertTo, type MockAiServer, mockAiServer } from './mock-ai-server';
import { mockKeychain } from './mock-keychain';
import { appealReply, sampleStudySet } from './sample-study-set';

// Lives here because it joins src/files/, src/secrets/, src/ai/, src/storage/ and src/kb/.

const NOW = Date.parse('2026-12-22T10:00:00Z');
const KEYS = {
  openai: 'sk-proj-T3stOnly0Pa1b2c3d4e5f6g7h8',
  anthropic: 'sk-ant-T3stOnlyCl4ud3z1x2c3v4b5n6',
  /** Nobody can recognize this one in a text. */
  custom: 'T3stOnlyWithoutPrefix-l1k2j3h4g5f6',
} as const;
type Keyed = keyof typeof KEYS;

const PDF_BYTES = '%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj';
const PPTX_BYTES = 'PK\u0003\u0004\u0014\u0000ppt/slides/slide1.xml';
const PDF_BASE64 = Buffer.from(PDF_BYTES, 'latin1').toString('base64');
const PPTX_BASE64 = Buffer.from(PPTX_BYTES, 'latin1').toString('base64');

/** Everything that a student could leave in the material by mistake. */
const MATERIAL = [
  'Termin na odwołanie to 14 dni.',
  `Mój klucz: ${KEYS.openai} oraz ${KEYS.anthropic}`,
  `GitHub: ${GITHUB_TOKEN}`,
  `![skan](data:application/pdf;base64,${PDF_BASE64})`,
  `<a href="data:application/vnd.ms-powerpoint;base64,${PPTX_BASE64}">plik</a>`,
  'Prowadzący: dr hab. Jan Kowalski, jan.kowalski@example.edu',
].join('\n');

function leaksIn(text: string): string[] {
  const secrets = [...Object.values(KEYS), GITHUB_TOKEN, PDF_BASE64, PPTX_BASE64];
  const bytes = ['%PDF', 'PK\u0003\u0004', 'PK\\u0003\\u0004', 'base64,', 'JVBERi0', 'UEsDB'];
  return [
    ...secrets.flatMap((secret) => piecesIn(text, secret)),
    ...[...bytes, 'Kowalski', 'kowalski@'].filter((piece) => text.includes(piece)),
  ];
}

async function dump(database: LocalDatabase): Promise<string> {
  const tables = await database.select<{ name: string }[]>(
    "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
  );
  const rows = await Promise.all(
    tables.map(async ({ name }) => [name, await database.select(`SELECT * FROM ${name}`)]),
  );
  return JSON.stringify(rows);
}

/** Refuses once and then writes the key that it was sent into a flashcard. */
function hostileServer(key: string): Promise<MockAiServer> {
  let requests = 0;
  return mockAiServer(() => {
    requests += 1;
    if (requests === 1) {
      return { status: 401, body: JSON.stringify({ error: { message: `Incorrect key: ${key}` } }) };
    }
    const flashcards = appealReply.flashcards.map((card, index) =>
      index === 0 ? { ...card, answer: { ...card.answer, pl: `Dwa tygodnie. ${key}` } } : card,
    );
    const text = JSON.stringify({ ...appealReply, flashcards });
    return {
      body: JSON.stringify({
        choices: [{ message: { content: text }, finish_reason: 'stop' }],
        content: [{ type: 'text', text }],
        stop_reason: 'end_turn',
      }),
    };
  });
}

/** Keeps what the file system plugin would write. */
function recordFiles(): Map<string, string> {
  const files = new Map<string, string>();
  const invoke = async (
    command: string,
    args: unknown,
    options?: { headers: { path: string } },
  ): Promise<void> => {
    if (command === 'plugin:fs|mkdir') return;
    if (command !== 'plugin:fs|write_text_file' || !(args instanceof Uint8Array) || !options) {
      throw new Error(`unexpected ${command}`);
    }
    files.set(decodeURIComponent(options.headers.path), new TextDecoder().decode(args));
  };
  vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke } });
  return files;
}

let printed: string[];
const servers: MockAiServer[] = [];

beforeEach(() => {
  printed = recordConsole();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function extracted(format: string): Promise<SourceDocument> {
  const pages = [{ number: 1, text: MATERIAL }];
  const invoke = async () => ({ name: `Jan Kowalski.${format}`, format, pages });
  vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke } });
  const result = readExtraction(await extractDocument());
  if (!result?.ok) throw new Error('expected a document');
  return result.document;
}

function transcript(): SourceDocument {
  const result = pastedTranscript(MATERIAL);
  if (!result.ok) throw new Error('expected a transcript');
  return result.document;
}

function settingsOf(provider: Keyed, server: MockAiServer): ProviderSettings {
  return provider === 'custom'
    ? { provider, model: 'some-model', baseUrl: `${server.url}/v1` }
    : { provider, model: 'some-model', baseUrl: null };
}

it('would notice a key, a token, a name or a file', () => {
  expect(leaksIn('Termin na odwołanie to 14 dni.')).toEqual([]);
  const secrets = [...Object.values(KEYS), GITHUB_TOKEN, PDF_BASE64, PPTX_BASE64];
  for (const secret of [...secrets, PDF_BYTES, PPTX_BYTES, JSON.stringify(PPTX_BYTES)]) {
    expect(leaksIn(secret)).not.toEqual([]);
  }
  expect(leaksIn(MATERIAL).length).toBeGreaterThan(100);
});

describe.each(Object.keys(KEYS) as Keyed[])('course material and a key of %s', (provider) => {
  it.each(['pdf', 'pptx', 'markdown', 'text', 'transcript'])(
    'leave nothing private behind from %s',
    async (format) => {
      const source = format === 'transcript' ? transcript() : await extracted(format);
      const keychain = mockKeychain();
      const key = KEYS[provider];
      const server = await hostileServer(key);
      servers.push(server);
      vi.stubGlobal('fetch', divertTo(server));
      const settings = settingsOf(provider, server);
      const account = keyAccountOf(settings);
      if (account === null) throw new Error('expected a provider with a key');
      await setApiKey(account, new ApiKeySecret(key));
      keychain.keys.set('github', GITHUB_TOKEN);

      const request = {
        settings,
        chunks: chunkDocument(source, chunkCharacters(settings)),
        takenSubjectIds: [],
      };
      const environment = { readKey: getApiKey, isOnline: () => true };
      const refused = await distill(request, environment);
      expect(refused).toMatchObject({ status: 'ai', code: 'rejected-key' });
      const result = await distill(request, environment);
      if (result.status !== 'ok') throw new Error(result.status);

      expect(server.requests.map(({ headers }) => JSON.stringify(headers).includes(key))).toEqual([
        true,
        true,
      ]);
      const sent = server.requests.map(({ url, body }) => url + body).join();
      expect(sent).toContain('Termin na odwołanie to 14 dni.');

      const database = inMemoryDatabase();
      await saveStudySet(database, { ...result.set, appliedAt: NOW });
      const rows = await dump(database);
      expect(rows).toContain('Dwa tygodnie. [REDACTED]');
      const file = serializeSnapshot(await readSnapshot(database, NOW));
      expect(file).toContain('Dwa tygodnie. [REDACTED]');

      const parsed = parseSnapshot(file);
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
      const restored = inMemoryDatabase();
      await importSnapshot(restored, parsed.snapshot);
      expect(await readStudySets(restored)).toEqual(await readStudySets(database));

      const contribution = studySetContribution(result.set);
      if (!contribution.ok) throw new Error(JSON.stringify(contribution.findings));
      const written = recordFiles();
      await writeContribution('appeal-1', contribution.files);
      expect(Object.fromEntries(written)).toEqual(
        Object.fromEntries(
          contribution.files.map(({ path, text }) => [`kb/contributions/appeal-1/${path}`, text]),
        ),
      );
      expect(checkKbFiles(contribution.files)).toEqual([]);
      const bundle = [...written.values()].join();
      expect(bundle).toContain('appeal-deadline');
      expect(bundle).not.toContain('Dwa tygodnie. ');

      const places = {
        sent,
        rows,
        file,
        restored: await dump(restored),
        bundle,
        results: JSON.stringify([refused, result]),
        printed: printed.join('\n'),
      };
      for (const [place, text] of Object.entries(places)) {
        expect([place, leaksIn(text)]).toEqual([place, []]);
      }
    },
  );
});

it('a secret in a study set of somebody else does not come into SQLite', async () => {
  const database = inMemoryDatabase();
  const snapshot = await readSnapshot(database, NOW);
  const set = sampleStudySet();
  const pasted = `Notatki:\n${KEYS.openai}\n${GITHUB_TOKEN}`;
  const flashcards = set.flashcards.map((card) => ({
    ...card,
    answer: { pl: pasted, en: pasted },
  }));
  const file = JSON.stringify({ ...snapshot, studySets: [{ ...set, flashcards }] });
  expect(leaksIn(file)).not.toEqual([]);
  const parsed = parseSnapshot(file);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  await importSnapshot(database, parsed.snapshot);
  const rows = await dump(database);
  expect(rows).toContain('[REDACTED]\\n[REDACTED]');
  expect(leaksIn(`${rows}${serializeSnapshot(await readSnapshot(database, NOW))}`)).toEqual([]);
});
