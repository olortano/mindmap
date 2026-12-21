import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { KbDraft } from '../domain/kb-contrib/draft';
import { parseSnapshot, serializeSnapshot } from '../domain/snapshot/snapshot';
import { githubClientId } from '../github/client-id';
import { signIn, signOut } from '../github/sign-in';
import { submitContribution } from '../github/submit-contribution';
import { starterSubjects } from '../kb/starter-subjects';
import { readKbDrafts, saveKbDraft } from '../storage/kb-drafts';
import { saveSetting } from '../storage/settings';
import { importSnapshot, readSnapshot } from '../storage/snapshot';
import { importSubject } from '../storage/subjects';
import { FakeGithub } from './fake-github';
import { GITHUB_TOKEN, githubHarness, piecesIn, recordConsole } from './github-harness';
import { inMemoryDatabase } from './in-memory-database';
import { starterFiles } from './kb-defects';
import type { MockAiServer } from './mock-ai-server';
import { type MockKeychain, mockKeychain } from './mock-keychain';
import { sampleDrafts } from './sample-drafts';

// Lives here because it joins src/github/, src/secrets/ and src/storage/.

const NOW = Date.parse('2026-12-21T20:15:30Z');
const DEVICE_CODE = 'd3v1ceT3stOnly9f8e7d6c5b4a39281706f5e4d3';

let keychain: MockKeychain;
let printed: string[];
let server: MockAiServer;
let github: FakeGithub;

beforeEach(async () => {
  keychain = mockKeychain();
  printed = recordConsole();
  const files = Object.fromEntries(starterFiles.map(({ path, text }) => [path, text]));
  github = new FakeGithub({ files, token: GITHUB_TOKEN, isEchoing: true });
  github.intercept = ({ url }) => {
    if (url === '/login/device/code') {
      return {
        body: JSON.stringify({
          device_code: DEVICE_CODE,
          user_code: 'WDJB-MJHT',
          verification_uri: 'https://github.com/login/device',
          expires_in: 900,
          interval: 5,
        }),
      };
    }
    if (url !== '/login/oauth/access_token') return undefined;
    return { body: JSON.stringify({ access_token: GITHUB_TOKEN, token_type: 'bearer' }) };
  };
  server = await github.serve();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await server.close();
});

it('stays in the keychain from sign-in to sign-out, whatever the student pastes', async () => {
  const { environment } = githubHarness(server);
  const seen: unknown[] = [];
  const clientId = githubClientId('Ov23liT3stOnlyClient');
  const signedIn = await signIn({ clientId, onCode: (code) => seen.push(code) }, environment);
  expect(signedIn).toEqual({ ok: true });
  expect([...keychain.keys]).toEqual([['github', GITHUB_TOKEN]]);

  const database = inMemoryDatabase();
  for (const subject of starterSubjects()) await importSubject(database, subject);
  await saveSetting(database, 'theme', `dark ${GITHUB_TOKEN}`);
  const pasted = JSON.parse(
    JSON.stringify(sampleDrafts).replaceAll('Written from scratch', `Written ${GITHUB_TOKEN}`),
  ) as readonly KbDraft[];
  for (const draft of pasted) await saveKbDraft(database, draft);

  const drafts = await readKbDrafts(database);
  const request = { subjectId: 'statistics', startedAt: NOW };
  const refused = await submitContribution({ ...request, drafts: pasted }, environment);
  expect(refused).toMatchObject({ ok: false, code: 'invalid' });
  expect(github.pullRequests).toEqual([]);
  const sent = await submitContribution({ ...request, drafts }, environment);
  expect(sent).toMatchObject({ ok: true });

  const tables = await database.select<{ name: string }[]>(
    "SELECT name FROM sqlite_schema WHERE type = 'table'",
  );
  const rows = await Promise.all(
    tables.map(({ name }) => database.select(`SELECT * FROM ${name}`)),
  );
  const file = serializeSnapshot(await readSnapshot(database, NOW));
  expect(file).toContain('Written [REDACTED]');
  const parsed = parseSnapshot(file);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  const restored = inMemoryDatabase();
  await importSnapshot(restored, parsed.snapshot);
  expect(await readSnapshot(restored, NOW)).toEqual(await readSnapshot(database, NOW));

  const everything = JSON.stringify([
    rows,
    file,
    seen,
    refused,
    sent,
    github.pullRequests,
    printed,
  ]);
  for (const secret of [GITHUB_TOKEN, DEVICE_CODE])
    expect(piecesIn(everything, secret)).toEqual([]);

  expect(await signOut()).toEqual({ ok: true });
  expect([...keychain.keys]).toEqual([]);
  expect(await submitContribution({ ...request, drafts }, environment)).toEqual({
    ok: false,
    code: 'signed-out',
    status: null,
  });
});
