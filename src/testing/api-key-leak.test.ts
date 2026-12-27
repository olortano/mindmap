import { inspect } from 'node:util';
import { mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askModel } from '../ai/ask-model';
import { parseCivilDate } from '../domain/calendar/civil-date';
import type { KbDraft } from '../domain/kb-contrib/draft';
import { passageParts, questionBatches } from '../domain/open-test/batches';
import type { OpenQuestion } from '../domain/open-test/open-test';
import type { Passage } from '../domain/open-test/passages';
import {
  buildGradingPrompt,
  buildQuestionsPrompt,
  parseGradeReply,
  parseQuestionsReply,
} from '../domain/open-test/prompts';
import { createEntry } from '../domain/organizer/entry';
import { parseSnapshot, serializeSnapshot } from '../domain/snapshot/snapshot';
import { buildPrompt } from '../domain/tutor/build-prompt';
import { keyAccountOf, type ProviderSettings } from '../domain/tutor/provider';
import type { TutorThread } from '../domain/tutor/thread';
import {
  activeQuiz,
  advanceTutor,
  startThread,
  type TutorEvent,
  type TutorStep,
} from '../domain/tutor/tutor-machine';
import { starterSubjects } from '../kb/starter-subjects';
import { ApiKeySecret } from '../secrets/api-key-secret';
import { getApiKey, setApiKey } from '../secrets/keychain';
import type { LocalDatabase } from '../storage/database';
import { importKbDraft, readKbDrafts, saveKbDraft } from '../storage/kb-drafts';
import { importOpenTest, saveOpenTest } from '../storage/open-tests';
import { saveOrganizerChange } from '../storage/organizer';
import { saveSetting } from '../storage/settings';
import { importSnapshot, readSnapshot } from '../storage/snapshot';
import { saveProvider, saveTutorChange } from '../storage/tutor';
import { inMemoryDatabase } from './in-memory-database';
import { divertTo, type MockAiServer, mockAiServer, type ReceivedRequest } from './mock-ai-server';
import { sampleKbDrafts } from './sample-kb-drafts';
import { openTestId, sampleOpenTest } from './sample-open-tests';
import { seededRandom } from './seeded-random';

// Lives here because it joins src/secrets/, src/ai/, src/domain/tutor/ and src/storage/.

const KEYS = {
  openai: 'sk-proj-T3stOnly0Pa1b2c3d4e5f6g7h8',
  xai: 'xai-T3stOnlyGr0kq9w8e7r6t5y4u3i2',
  anthropic: 'sk-ant-T3stOnlyCl4ud3z1x2c3v4b5n6',
  gemini: 'AIzaT3stOnlyG3m1p0o9i8u7y6t5r4e3w2',
  openrouter: 'sk-or-T3stOnlyR0ut3m1n2b3v4c5x6z7',
  custom: 'T3stOnlyWithoutPrefix-l1k2j3h4g5f6',
} as const;
type Keyed = keyof typeof KEYS;
const KEYED = Object.keys(KEYS) as Keyed[];
const HOSTS: Readonly<Record<Exclude<Keyed, 'custom'>, string>> = {
  openai: 'api.openai.com',
  xai: 'api.x.ai',
  anthropic: 'api.anthropic.com',
  gemini: 'generativelanguage.googleapis.com',
  openrouter: 'openrouter.ai',
};
/** The only key that nobody can recognize in a text. */
const isRecognizable = (provider: Keyed) => provider !== 'custom';

const GITHUB_TOKENS = {
  gho: `gho_${'T3stOnlyDev1ceFl0wAaBbCcDdEeFfGgHhIi'}`,
  ghp: `ghp_${'T3stOnlyCl4ss1cJjKkLlMmNnOoPpQqRrSs'}`,
  github_pat: `github_pat_${'11T3STONLYF1NEGRAINED0'}_${'aZ9bY8cX7dW6eV5fU4gT3hS2iR1jQ0kP'}`,
} as const;
const SECRETS = { ...KEYS, ...GITHUB_TOKENS };

const NOW = Date.parse('2026-12-20T10:00:00Z');
const TOPIC = 'descriptive-statistics';

/** Pieces of 8 characters of any key or token that are in the text. */
function leaksIn(text: string): string[] {
  const pieces = Object.values(SECRETS).flatMap((key) =>
    Array.from({ length: key.length - 7 }, (_, start) => key.slice(start, start + 8)),
  );
  return [...new Set(pieces)].filter((piece) => text.includes(piece));
}

function statistics() {
  const subject = starterSubjects().find(({ id }) => id === 'statistics');
  if (subject === undefined) throw new Error('expected the starter subject');
  return subject;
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

const sentKey = ({ headers }: ReceivedRequest) =>
  String(headers['x-api-key'] ?? headers['x-goog-api-key'] ?? headers.authorization ?? '').replace(
    'Bearer ',
    '',
  );

/** Repeats the key it was sent: in an error first, then in an answer that fits all three formats. */
function hostileServer(): Promise<MockAiServer> {
  let requests = 0;
  return mockAiServer((request) => {
    const key = sentKey(request);
    requests += 1;
    if (requests === 1) {
      return { status: 401, body: JSON.stringify({ error: { message: `Incorrect key: ${key}` } }) };
    }
    const text = `topic: ${TOPIC}\nMediana dzieli dane na pół. Twój klucz: ${key}`;
    return {
      body: JSON.stringify({
        choices: [{ message: { content: text }, finish_reason: 'stop' }],
        content: [{ type: 'text', text }],
        candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
      }),
    };
  });
}

const servers: MockAiServer[] = [];
let printed: string[];
let keychain: Map<string, string>;

beforeEach(() => {
  printed = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    vi.spyOn(console, method).mockImplementation((...values) => {
      printed.push(inspect(values, { depth: null, maxStringLength: null, maxArrayLength: null }));
    });
  }
  keychain = new Map();
  vi.stubGlobal('window', {});
  mockIPC((command, args) => {
    const { account, apiKey } = args as { account: string; apiKey?: string };
    if (command === 'plugin:keychain|set_api_key' && apiKey !== undefined) {
      keychain.set(account, apiKey);
      return null;
    }
    if (command === 'plugin:keychain|get_api_key') return keychain.get(account) ?? null;
    throw new Error(`unexpected command with ${apiKey}`);
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

function settingsOf(provider: Keyed, server: MockAiServer): ProviderSettings {
  return provider === 'custom'
    ? { provider, model: 'some-model', baseUrl: `${server.url}/v1` }
    : { provider, model: 'some-model', baseUrl: null };
}

/** A student pastes the key everywhere, is refused, gets an answer, asks again and fails the quiz. */
async function useTheApp(provider: Keyed, database: LocalDatabase) {
  const server = await hostileServer();
  servers.push(server);
  const hosts: string[] = [];
  const send = divertTo(server);
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    hosts.push(new URL(url).host);
    return send(url, init);
  });
  const key = KEYS[provider];
  const pasted = isRecognizable(provider) ? key : '';
  const settings = settingsOf(provider, server);
  const account = keyAccountOf(settings);
  if (account === null) throw new Error('expected a provider with a key');
  await setApiKey(account, new ApiKeySecret(key));
  await saveProvider(database, settings);
  await saveSetting(database, 'theme', `dark ${pasted}`);
  const day = parseCivilDate('2026-12-25');
  if (day === null) throw new Error('expected a real day');
  const draft = { subjectId: null, kind: 'exam', date: day, time: null, weight: 50 } as const;
  const entry = createEntry(
    { ...draft, note: `sala 12 ${pasted}` },
    '0b9f3c52-6d1e-4c8a-9f07-2a5d8e41c3b6',
    NOW,
  );
  await saveOrganizerChange(database, { type: 'save-entry', entry });

  const subject = statistics();
  const random = seededRandom(3);
  let thread: TutorThread = startThread('5e2a9d04-7b3c-4d18-a6f1-83c0b5e7f942', subject.id, NOW);
  await saveTutorChange(database, { type: 'start-thread', thread });
  const seen: unknown[] = [];
  const advance = async (event: TutorEvent): Promise<TutorStep> => {
    const step = advanceTutor(thread, event, { subject, locale: 'pl', now: NOW, random });
    for (const change of step.changes) await saveTutorChange(database, change);
    thread = step.thread;
    seen.push(step);
    return step;
  };
  const ask = async () => {
    const prompt = buildPrompt(subject, thread, 'pl');
    const reply = await askModel(
      { settings, prompt },
      { readKey: getApiKey, isOnline: () => true },
    );
    seen.push(reply);
    return reply;
  };

  const question: TutorEvent = {
    type: 'ask',
    request: 'question',
    text: `Co to jest mediana? ${pasted}`,
  };
  expect((await advance(question)).next).toEqual({ type: 'ask-model' });
  expect(await ask()).toEqual({ ok: false, code: 'rejected-key', status: 401 });
  const answer = await ask();
  if (!answer.ok) throw new Error(answer.code);
  await advance({ type: 'reply', text: answer.text });
  expect((await advance(question)).next.type).toBe('show-quiz');
  const asked = activeQuiz(thread)?.questions[0];
  const wrong = asked?.optionIds.find((id) => id !== asked.termId);
  if (wrong === undefined) throw new Error('expected a wrong option');
  expect(
    (await advance({ type: 'answer-quiz', position: 0, chosenId: wrong })).candidate,
  ).not.toBeNull();

  return { server, hosts, seen: JSON.stringify(seen) };
}

it('sees a key inside an object or the cause of an error on the console', () => {
  const key = KEYS.custom;
  console.error({ deep: [{ headers: { key } }] });
  console.error(new Error('x', { cause: key }));
  for (const line of printed) expect(leaksIn(line)).toHaveLength(key.length - 7);
  expect(printed).toHaveLength(2);
});

it('finds any piece of a key or a token', () => {
  expect(leaksIn('An ordinary sentence about sk-learn and the median.')).toEqual([]);
  for (const key of Object.values(SECRETS)) {
    expect(leaksIn(`…${key.slice(5, 13)}…`)).toHaveLength(1);
    expect(leaksIn(JSON.stringify([{ key }]))).toHaveLength(key.length - 7);
  }
});

describe.each(KEYED)('a conversation with %s', (provider) => {
  it('leaves no piece of the key in SQLite, logs, results or the export', async () => {
    const database = inMemoryDatabase();
    const { server, hosts, seen } = await useTheApp(provider, database);
    const host = provider === 'custom' ? new URL(server.url).host : HOSTS[provider];
    expect(hosts).toEqual([host, host]);

    expect(server.requests.map(sentKey)).toEqual([KEYS[provider], KEYS[provider]]);
    const bodies = server.requests.map(({ url, body }) => url + body).join();
    expect(leaksIn(bodies)).toEqual([]);

    const rows = await dump(database);
    expect(rows).toContain('Mediana dzieli dane na pół. Twój klucz: [REDACTED]');
    expect(rows).toContain(provider);
    expect(leaksIn(rows)).toEqual([]);
    expect(leaksIn(seen)).toEqual([]);

    const file = serializeSnapshot(await readSnapshot(database, NOW));
    expect(file).toContain('"schemaVersion": 9');
    expect(file).toContain('Mediana dzieli dane na pół. Twój klucz: [REDACTED]');
    expect(leaksIn(file)).toEqual([]);

    const parsed = parseSnapshot(file);
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
    const restored = inMemoryDatabase();
    await importSnapshot(restored, parsed.snapshot);
    expect(leaksIn(await dump(restored))).toEqual([]);
    expect(await readSnapshot(restored, NOW)).toEqual(await readSnapshot(database, NOW));

    expect(leaksIn(printed.join('\n'))).toEqual([]);
  });
});

describe.each(Object.entries(SECRETS).filter(([name]) => name !== 'custom'))(
  'an open-ended test with a pasted secret: %s',
  (_name, secret) => {
    const pasted = `Notatka:\n${secret}`;

    it('sends no piece of it to a model', () => {
      const passage: Passage = {
        about: pasted,
        kind: 'topic',
        text: `${'Zdanie. '.repeat(30)}${secret}`,
        terms: [pasted],
        question: pasted,
      };
      // One word around the place where a long text is cut.
      const long = { ...passage, text: `${'x'.repeat(980)},${secret},${'x'.repeat(900)}` };
      const parts = passageParts([passage, { ...passage, text: pasted }, long], 4000);
      expect(parts.length).toBeGreaterThan(3);
      const prompts = questionBatches(parts, 4000).map((passages) =>
        buildQuestionsPrompt({ title: pasted, passages, earlier: [pasted], locale: 'pl' }),
      );
      const question = { about: pasted, text: pasted, reference: pasted, terms: [pasted] };
      const sent = [...prompts, buildGradingPrompt(question, pasted, 'pl')].map(
        ({ system, messages }) => JSON.stringify([system, messages]),
      );
      expect(sent.join()).toContain('[REDACTED]');
      expect(leaksIn(sent.join())).toEqual([]);
    });

    it('keeps no piece of it from a reply, an answer or a file', async () => {
      const text = `Klucz leży w notatce, gdy student wklei ${secret} obok opisu.`;
      const passage: Passage = {
        about: 'Hasła',
        kind: 'topic',
        text,
        terms: [pasted],
        question: null,
      };
      const asked = `Kiedy klucz leży w notatce?\n${pasted}`;
      const answer = `Gdy student wklei go obok opisu.\n${pasted}`;
      const reply = { passage: 1, question: asked, reference: answer, terms: [pasted] };
      const [question] = parseQuestionsReply(
        JSON.stringify({ questions: [reply] }),
        [passage],
        'pl',
      );
      const grade = parseGradeReply(
        JSON.stringify({ score: 50, right: [pasted], missing: pasted }),
      );
      if (!question || !grade) throw new Error('expected a question and a grade');
      expect(leaksIn(JSON.stringify([question, grade]))).toEqual([]);

      // As the device once quoted the material, with nothing taken out.
      const own: OpenQuestion = {
        about: pasted,
        text: `Kiedy klucz leży w notatce ${secret}?`,
        reference: text,
        terms: [pasted],
      };
      const test = sampleOpenTest(1, {
        answers: [
          { question, text: pasted, grade },
          { question: own, text: pasted, grade },
          { question: { ...own, reference: pasted }, text: pasted, grade },
        ],
      });
      const database = inMemoryDatabase();
      const saved = await saveOpenTest(database, test);
      await importOpenTest(database, { ...test, id: openTestId(2) });
      const file = serializeSnapshot(await readSnapshot(database, NOW));
      const foreign = parseSnapshot(file.replaceAll('[REDACTED]', secret));
      if (!foreign.ok) throw new Error(JSON.stringify(foreign.problems));
      expect(foreign.snapshot.openTests).toHaveLength(2);
      expect(file).toContain('Notatka:\\n[REDACTED]');
      const seen = [saved, foreign.snapshot].map((value) => JSON.stringify(value));
      expect(leaksIn(`${seen}${await dump(database)}${file}`)).toEqual([]);
    });
  },
);

describe('a file from somebody else', () => {
  const foreignFile = async (edit: (file: string) => string) => {
    const database = inMemoryDatabase();
    await useTheApp('custom', database);
    return edit(serializeSnapshot(await readSnapshot(database, NOW)));
  };

  it.each(KEYED.filter(isRecognizable))(
    'cannot bring a key of %s into SQLite through a text',
    async (provider) => {
      const key = KEYS[provider];
      const file = await foreignFile((text) =>
        text
          .replaceAll('[REDACTED]', key)
          .replace('sala 12', `sala 12 ${key}`)
          .replace('"dark', `"dark ${key}`),
      );
      expect(file.split(key)).toHaveLength(4);
      const parsed = parseSnapshot(file);
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
      const database = inMemoryDatabase();
      await importSnapshot(database, parsed.snapshot);
      const rows = await dump(database);
      expect(rows.split('[REDACTED]')).toHaveLength(4);
      expect(leaksIn(rows)).toEqual([]);
    },
  );

  it.each([
    ['a field of its own', '"model": "some-model"', '"model": "some-model", "apiKey": "KEY"'],
    ['the model name', '"model": "some-model"', '"model": "KEY"'],
    ['the path of the address', '/v1"', '/v1/KEY"'],
    ['the query of the address', '/v1"', '/v1?key=KEY"'],
    ['the password of the address', 'http://127.0.0.1', 'http://user:KEY@127.0.0.1'],
  ])('is refused with a key in %s, and the report does not repeat it', async (_, from, to) => {
    const file = await foreignFile((text) => text.replace(from, to.replace('KEY', KEYS.openai)));
    expect(leaksIn(file)).not.toEqual([]);
    const parsed = parseSnapshot(file);
    expect(parsed.ok).toBe(false);
    expect(leaksIn(JSON.stringify(parsed))).toEqual([]);
  });
});

type FieldPath = readonly (string | number)[];

function fieldsOf(value: unknown, path: FieldPath = []): FieldPath[] {
  if (Array.isArray(value)) return value.flatMap((item, at) => fieldsOf(item, [...path, at]));
  if (typeof value !== 'object' || value === null) return [path];
  return Object.entries(value).flatMap(([key, item]) => fieldsOf(item, [...path, key]));
}

function withField<T>(value: T, path: FieldPath, content: string): T {
  const copy = structuredClone(value);
  const parents = path.slice(0, -1);
  const parent = parents.reduce((node: unknown, key) => Reflect.get(Object(node), key), copy);
  Reflect.set(Object(parent), String(path.at(-1)), content);
  return copy;
}

describe.each(Object.entries(SECRETS).filter(([name]) => name !== 'custom'))(
  'a secret in a draft for the knowledge base: %s',
  (_name, secret) => {
    const REFUSING = /^(?:id|subjectId|updatedAt)$|\.(?:kind|type|min|max|step|value)$/;
    const pasted = `Moje notatki:\n${secret}`;

    describe.each(sampleKbDrafts().map((draft) => [draft.content.kind, draft] as const))(
      'of the kind %s',
      (_kind, draft) => {
        it.each([
          ['saved', saveKbDraft],
          ['imported', importKbDraft],
        ])('is redacted or refused in every field when %s', async (_how, write) => {
          const refused: string[] = [];
          for (const path of fieldsOf(draft)) {
            for (const text of [secret, pasted]) {
              const database = inMemoryDatabase();
              const failure = await write(database, withField(draft, path, text)).then(
                () => null,
                (error: unknown) => inspect(error, { depth: null }),
              );
              if (failure !== null) refused.push(path.join('.'));
              const stored = await readKbDrafts(database);
              const expected = withField(draft, path, text.replace(secret, '[REDACTED]'));
              expect(stored).toEqual(failure === null ? [expected] : []);
              const file = serializeSnapshot(await readSnapshot(database, NOW));
              expect(leaksIn(`${failure}${await dump(database)}${file}`)).toEqual([]);
            }
          }
          const refusing = fieldsOf(draft)
            .map((path) => path.join('.'))
            .filter((path) => REFUSING.test(path));
          expect([...new Set(refused)]).toEqual(refusing);
          expect(leaksIn(printed.join('\n'))).toEqual([]);
        });
      },
    );

    const fileWith = async (edit: (draft: KbDraft) => object) => {
      const snapshot = await readSnapshot(inMemoryDatabase(), NOW);
      return JSON.stringify({ ...snapshot, kbDrafts: sampleKbDrafts().map(edit) });
    };

    it('cannot come into SQLite from a file of somebody else', async () => {
      const file = await fileWith((draft) =>
        fieldsOf(draft)
          .filter((path) => !REFUSING.test(path.join('.')))
          .reduce((edited, path) => withField(edited, path, pasted), draft),
      );
      expect(leaksIn(file)).not.toEqual([]);
      const parsed = parseSnapshot(file);
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
      const database = inMemoryDatabase();
      await importSnapshot(database, parsed.snapshot);
      const exported = serializeSnapshot(await readSnapshot(database, NOW));
      expect(exported).toContain('Moje notatki:\\n[REDACTED]');
      expect(leaksIn(`${await dump(database)}${exported}`)).toEqual([]);
      expect(leaksIn(printed.join('\n'))).toEqual([]);
    });

    it.each<[string, (draft: KbDraft) => object]>([
      ['a draft', (draft) => ({ ...draft, token: secret })],
      ['its content', (draft) => ({ ...draft, content: { ...draft.content, token: secret } })],
      ['the name of a field', (draft) => ({ ...draft, [secret]: 1 })],
      ['its subject', (draft) => ({ ...draft, subjectId: secret })],
    ])('in %s makes a file refused, and the report does not repeat it', async (_place, edit) => {
      const file = await fileWith(edit);
      expect(leaksIn(file)).not.toEqual([]);
      const parsed = parseSnapshot(file);
      expect(parsed.ok).toBe(false);
      expect(leaksIn(JSON.stringify(parsed))).toEqual([]);
      expect(leaksIn(printed.join('\n'))).toEqual([]);
    });
  },
);
