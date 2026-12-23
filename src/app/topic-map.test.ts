import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiEnvironment } from '../ai/ask-model';
import { chunkCharacters } from '../ai/distill';
import { mapSubjectId, type TopicFile, topicStatus } from '../domain/course/topic';
import { serializeSnapshot } from '../domain/snapshot/snapshot';
import type { ProviderSettings } from '../domain/tutor/provider';
import { ApiKeySecret } from '../secrets/api-key-secret';
import { getApiKey, setApiKey } from '../secrets/keychain';
import {
  deleteTopic,
  deleteTopicFile,
  readTopicRecords,
  readTopics,
  saveTopic,
  saveTopicFile,
} from '../storage/course-topics';
import type { LocalDatabase } from '../storage/database';
import { saveSetting } from '../storage/settings';
import { readSnapshot } from '../storage/snapshot';
import { importSubject } from '../storage/subjects';
import { piecesIn, recordConsole } from '../testing/github-harness';
import { inMemoryDatabase } from '../testing/in-memory-database';
import {
  divertTo,
  type MockAiServer,
  type MockAnswer,
  mockAiServer,
} from '../testing/mock-ai-server';
import { mockKeychain } from '../testing/mock-keychain';
import { APPEAL_NOTES, appealMapReply } from '../testing/sample-map-reply';
import { sampleSubject } from '../testing/sample-subject';
import { sampleTopic } from '../testing/sample-topics';
import { type MapResult, makeDeviceMap, makeModelMap } from './topic-map';

const OPENAI: ProviderSettings = { provider: 'openai', model: 'some-model', baseUrl: null };
const KEY = 'sk-proj-T3stOnly0Pa1b2c3d4e5f6g7h8';
const NOW = Date.parse('2026-12-23T10:00:00Z');
const { files: _files, map: _map, ...topic } = sampleTopic();

const file = (name: string, text: string, addedAt = 200): TopicFile => ({
  name,
  format: 'markdown',
  pages: [{ number: 1, text }],
  addedAt,
});
const notes = file('notatki.md', APPEAL_NOTES);

const reply = (content: object): MockAnswer => ({
  body: JSON.stringify({
    choices: [{ message: { content: JSON.stringify(content) }, finish_reason: 'stop' }],
  }),
});

let database: LocalDatabase;
let printed: string[];
const servers: MockAiServer[] = [];

beforeEach(async () => {
  printed = recordConsole();
  database = inMemoryDatabase();
  await importSubject(database, sampleSubject());
  await saveTopic(database, topic);
  await saveTopicFile(database, topic.id, notes);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function modelSaying(...answers: readonly MockAnswer[]): Promise<MockAiServer> {
  const left = [...answers];
  const server = await mockAiServer(() => left.shift() ?? { status: 500, body: '{}' });
  servers.push(server);
  vi.stubGlobal('fetch', divertTo(server));
  return server;
}

const makeOnDevice = (now = NOW) => makeDeviceMap({ database, topic, now: () => now });

function askModel(
  changes: Partial<AiEnvironment> = {},
  signal: AbortSignal = new AbortController().signal,
  onProgress: (progress: { finished: number; total: number }) => void = () => undefined,
): Promise<MapResult> {
  return makeModelMap(
    { database, topic, now: () => NOW, settings: OPENAI, signal, onProgress },
    { readKey: async () => new ApiKeySecret(KEY), isOnline: () => true, ...changes },
  );
}

async function saved() {
  const [first] = await readTopics(database);
  if (first === undefined) throw new Error('expected a topic');
  return first;
}

describe('a map made on the device', () => {
  it('comes from the files and says so, without a request, also with a provider set up', async () => {
    const server = await modelSaying(reply(appealMapReply));
    await saveSetting(database, 'tutor.provider', JSON.stringify(OPENAI));
    expect(await makeOnDevice()).toEqual({ status: 'made' });
    const made = await saved();
    expect(topicStatus(made)).toBe('ready');
    expect(made.map).toMatchObject({
      madeBy: 'device',
      sources: [{ name: 'notatki.md', addedAt: 200 }],
      set: { appliedAt: NOW, subject: { id: mapSubjectId(topic.id) } },
    });
    const labels = made.map?.set.subject.mindMap.nodes.map(({ label }) => label.pl);
    expect(labels).toEqual(expect.arrayContaining(['Termin', 'Organ']));
    expect(server.requests).toEqual([]);
  });

  it('is the same for the same files', async () => {
    await makeOnDevice();
    const first = await saved();
    await makeOnDevice();
    expect(await saved()).toEqual(first);
  });

  it('keeps the map from before when the files hold nothing to read', async () => {
    await makeOnDevice();
    const { map } = await saved();
    await saveTopicFile(database, topic.id, file('notatki.md', '  \n', 300));
    expect(await makeOnDevice(NOW + 1)).toEqual({ status: 'empty' });
    const kept = await saved();
    expect(kept.map).toEqual(map);
    expect(topicStatus(kept)).toBe('outdated');
  });
});

describe('a map made by a model', () => {
  it('sends the text of the files once and keeps what comes back', async () => {
    const server = await modelSaying(reply(appealMapReply));
    const progress: object[] = [];
    expect(await askModel({}, undefined, (step) => progress.push(step))).toEqual({
      status: 'made',
    });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.body).toContain('Termin biegnie od doręczenia.');
    expect(progress.at(-1)).toEqual({ finished: 1, total: 1 });
    const { map } = await saved();
    expect(map).toMatchObject({
      madeBy: 'model',
      sources: [{ name: 'notatki.md', addedAt: 200 }],
      set: { appliedAt: NOW, subject: { id: mapSubjectId(topic.id) } },
    });
    const { topics = [], glossary } = map?.set.subject ?? {};
    expect(topics.map(({ title, place }) => [title.pl, place?.pl])).toEqual([
      ['Odwołanie', 'notatki.md'],
      ['Termin', 'notatki.md'],
      ['Organ', 'notatki.md'],
    ]);
    expect(glossary).toHaveLength(1);
    expect(map?.set.flashcards).toHaveLength(1);
  });

  it.each<[string, readonly MockAnswer[], object]>([
    ['refuses the key', [{ status: 401, body: '{}' }], { status: 'ai', code: 'rejected-key' }],
    ['is down', [{ status: 503, body: '' }], { status: 'ai', code: 'provider-error' }],
    [
      'never answers in the right shape',
      [reply({}), reply({}), reply({})],
      { status: 'unusable-reply' },
    ],
  ])('leaves the map from before when it %s', async (_name, answers, expected) => {
    await makeOnDevice();
    const before = await saved();
    await modelSaying(...answers);
    expect(await askModel()).toMatchObject({ ...expected, done: [] });
    expect(await saved()).toEqual(before);
  });

  it('is not asked offline or without a key, and no map from the device takes its place', async () => {
    const server = await modelSaying(reply(appealMapReply));
    expect(await askModel({ isOnline: () => false })).toMatchObject({ code: 'offline' });
    expect(await askModel({ readKey: async () => null })).toMatchObject({ code: 'missing-key' });
    expect(server.requests).toEqual([]);
    expect((await saved()).map).toBeNull();
  });

  it('is not asked about files without text', async () => {
    const server = await modelSaying(reply(appealMapReply));
    await saveTopicFile(database, topic.id, file('notatki.md', '\n'));
    expect(await askModel()).toEqual({ status: 'empty' });
    expect(server.requests).toEqual([]);
  });

  it('changes nothing after Cancel, before the answer or between two parts', async () => {
    await makeOnDevice();
    const before = await saved();
    const cancelled = { status: 'ai', code: 'cancelled', done: [] };

    const silent = await modelSaying({ stall: 'before-headers' });
    const early = new AbortController();
    const waiting = askModel({}, early.signal);
    await vi.waitFor(() => expect(silent.requests).toHaveLength(1));
    early.abort();
    expect(await waiting).toMatchObject(cancelled);
    expect(await saved()).toEqual(before);

    const server = await modelSaying(reply(appealMapReply));
    const late = new AbortController();
    const result = await askModel({}, late.signal, ({ finished }) => {
      if (finished === 1) late.abort();
    });
    expect(result).toMatchObject(cancelled);
    expect(server.requests).toHaveLength(1);
    expect(await saved()).toEqual(before);
  });

  it('names the files that it read, not the ones that came while it worked', async () => {
    await modelSaying(reply(appealMapReply));
    const result = await askModel({
      readKey: async () => {
        await saveTopicFile(database, topic.id, file('nowe.md', 'Nowy tekst.', 300));
        await deleteTopicFile(database, topic.id, 'notatki.md');
        return new ApiKeySecret(KEY);
      },
    });
    expect(result).toEqual({ status: 'made' });
    const made = await saved();
    expect(made.map?.sources).toEqual([{ name: 'notatki.md', addedAt: 200 }]);
    expect(topicStatus(made)).toBe('outdated');
  });

  it('does not bring back a topic that was deleted meanwhile', async () => {
    await modelSaying(reply(appealMapReply));
    const readKey = async () => {
      await deleteTopic(database, topic.id);
      return new ApiKeySecret(KEY);
    };
    await askModel({ readKey }).catch(() => undefined);
    expect(await readTopics(database)).toEqual([]);
  });

  it('sends a long file in parts and counts them', async () => {
    const paragraph = 'Strona ma 14 dni na odwołanie od decyzji organu.\n\n';
    const count = Math.ceil((chunkCharacters(OPENAI) * 1.5) / paragraph.length);
    await saveTopicFile(database, topic.id, file('notatki.md', paragraph.repeat(count)));
    const server = await modelSaying(reply(appealMapReply), reply(appealMapReply));
    const progress: object[] = [];
    await askModel({}, undefined, (step) => progress.push(step));
    expect(server.requests).toHaveLength(2);
    expect(progress.at(-1)).toEqual({ finished: 2, total: 2 });
  });
});

it('keeps the key in the keychain and in the header, even when it is in a file and in the reply', async () => {
  mockKeychain();
  await setApiKey('openai', new ApiKeySecret(KEY));
  await saveTopicFile(
    database,
    topic.id,
    file(`${KEY}.md`, `# Klucz\n\nMój klucz to ${KEY}.\n\n## Termin\n\nMa ${KEY} dni.`),
  );
  const note = { pl: `Klucz ${KEY}`, en: `Key ${KEY}` };
  const [first, ...others] = appealMapReply.topics;
  const echo = { ...appealMapReply, topics: [{ ...first, note }, ...others] };
  const server = await modelSaying(
    { status: 401, body: JSON.stringify({ error: { message: `Incorrect key ${KEY}` } }) },
    reply(echo),
    reply(echo),
    reply(echo),
  );

  const results: MapResult[] = [];
  const dumps: unknown[] = [];
  results.push(await makeOnDevice());
  dumps.push(await readTopicRecords(database));
  for (const _attempt of [1, 2]) {
    results.push(await askModel({ readKey: getApiKey }));
    dumps.push(await readTopicRecords(database));
  }
  expect(results[0]).toEqual({ status: 'made' });
  expect(results[1]).toMatchObject({ status: 'ai', code: 'rejected-key' });

  const { requests } = server;
  expect(requests.length).toBeGreaterThan(1);
  for (const { headers } of requests) expect(headers.authorization).toBe(`Bearer ${KEY}`);
  const bodies = requests.map(({ body, url }) => url + body);
  const backup = serializeSnapshot(await readSnapshot(database, NOW));
  const everything = JSON.stringify([bodies, results, dumps, backup, printed]);
  expect(everything).toContain('[REDACTED]');
  expect(piecesIn(everything, KEY)).toEqual([]);
});
