import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiEnvironment } from '../ai/ask-model';
import type { ListedTopic, TopicRecord } from '../domain/course/topic';
import type { ProviderSettings } from '../domain/tutor/provider';
import { ApiKeySecret } from '../secrets/api-key-secret';
import { importTopic, readTopics } from '../storage/course-topics';
import type { LocalDatabase } from '../storage/database';
import { saveOpenTest } from '../storage/open-tests';
import { piecesIn, recordConsole } from '../testing/github-harness';
import { inMemoryDatabase } from '../testing/in-memory-database';
import {
  divertTo,
  type MockAiServer,
  type MockAnswer,
  mockAiServer,
} from '../testing/mock-ai-server';
import { sampleAnswer, sampleOpenTest, sampleQuestion } from '../testing/sample-open-tests';
import { studySubject } from '../testing/sample-study-set';
import { sampleTopic, topicId } from '../testing/sample-topics';
import { courseScope, kbScope } from './open-test-scope';
import {
  gradeWithModel,
  hasPastedKey,
  type QuestionsWanted,
  questionsFromDevice,
  questionsFromModel,
} from './open-test-work';

const OPENAI: ProviderSettings = { provider: 'openai', model: 'some-model', baseUrl: null };
const OLLAMA: ProviderSettings = {
  provider: 'ollama',
  model: 'llama3',
  baseUrl: 'http://localhost:11434/v1',
};
/** No prefix that `redactApiKeys` knows. */
const KEY = 'T3stOnly0Pa1b2c3d4e5f6g7h8';
const NOW = Date.parse('2026-12-23T10:00:00Z');
const subject = studySubject();

const notes: TopicRecord = sampleTopic(1, {
  map: null,
  files: [
    {
      name: 'notatki.md',
      format: 'markdown',
      pages: [
        {
          number: 1,
          text: '# Odwołanie\n\n## Termin\n\nTermin biegnie od doręczenia.\n\n## Organ\n\nSprawę bada organ wyższego stopnia.',
        },
      ],
      addedAt: 200,
    },
  ],
});

const says = (content: unknown): MockAnswer => ({
  body: JSON.stringify({
    choices: [{ message: { content: JSON.stringify(content) }, finish_reason: 'stop' }],
  }),
});
const questionsReply = says({
  questions: [
    { passage: 1, question: 'Od kiedy biegnie termin?', reference: 'Od doręczenia.', terms: [] },
  ],
});
const gradeReply = says({ score: 72, right: ['Dobry termin.'], missing: ['Brak organu.'] });

let database: LocalDatabase;
let printed: string[];
const servers: MockAiServer[] = [];

beforeEach(() => {
  printed = recordConsole();
  database = inMemoryDatabase();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function modelSaying(answer: MockAnswer): Promise<MockAiServer> {
  const server = await mockAiServer(answer);
  servers.push(server);
  vi.stubGlobal('fetch', divertTo(server));
  return server;
}

const environment = (changes: Partial<AiEnvironment> = {}) => ({
  readKey: vi.fn(async (): Promise<ApiKeySecret | null> => new ApiKeySecret(KEY)),
  isOnline: () => true,
  ...changes,
});

async function wanted(
  records: readonly TopicRecord[] = [],
  change: Partial<QuestionsWanted> = {},
): Promise<QuestionsWanted> {
  for (const record of records) await importTopic(database, record);
  const topics: readonly ListedTopic[] = await readTopics(database);
  const all = { database, subject, topics, earlier: [], scopeId: null, count: 3, now: NOW };
  return { ...all, locale: 'pl', ...change };
}

const access = (
  settings: ProviderSettings = OPENAI,
  signal: AbortSignal = new AbortController().signal,
) => ({ settings, signal });

async function aboutOf(request: QuestionsWanted): Promise<readonly string[]> {
  const outcome = await questionsFromDevice(request);
  return outcome.ok ? outcome.value.map(({ about }) => about) : [];
}

describe('questions from the device', () => {
  it('come from the knowledge base and from the files of the topics, without a request', async () => {
    const server = await modelSaying(questionsReply);
    const about = await aboutOf(await wanted([notes], { count: 10 }));
    expect(about).toEqual(expect.arrayContaining(['Motion (pl)', 'speed (pl)', 'Termin', 'Organ']));
    expect(server.requests).toEqual([]);
  });

  it('are about the chosen topic alone', async () => {
    const own = await wanted([notes], { count: 10, scopeId: courseScope(notes.id) });
    expect(await aboutOf(own)).toEqual(expect.arrayContaining(['Termin', 'Organ']));
    expect(await aboutOf(own)).not.toContain('Motion (pl)');
    const inBase = await aboutOf({ ...own, scopeId: kbScope('motion') });
    expect(inBase).toContain('Motion (pl)');
    expect(inBase).not.toContain('Termin');
  });

  it('use the map of a topic while it is up to date', async () => {
    const mapped = sampleTopic(1);
    const request = await wanted([mapped], { count: 10, scopeId: courseScope(mapped.id) });
    const titles = mapped.map?.set.subject.topics.map(({ title }) => title.pl) ?? [];
    expect(await aboutOf(request)).toEqual(expect.arrayContaining(titles));
  });

  it('start with what earlier tests did not ask about', async () => {
    const request = await wanted([], { count: 1 });
    const [first = ''] = await aboutOf(request);
    const answer = sampleAnswer({ question: sampleQuestion({ about: first }) });
    const earlier = [sampleOpenTest(1, { answers: [answer] })];
    expect(await aboutOf({ ...request, earlier })).not.toEqual([first]);
  });

  it('cannot come from files without text', async () => {
    const empty = sampleTopic(2, {
      map: null,
      files: [{ name: 'a.md', format: 'markdown', pages: [{ number: 1, text: ' ' }], addedAt: 1 }],
    });
    const request = await wanted([empty], { scopeId: courseScope(topicId(2)) });
    const server = await modelSaying(questionsReply);
    const nothing = { ok: false, failure: 'nothing-to-ask' };
    expect(await questionsFromDevice(request)).toEqual(nothing);
    const { readKey, ...others } = environment();
    expect(await questionsFromModel(request, access(), { readKey, ...others })).toEqual(nothing);
    expect(server.requests).toEqual([]);
    expect(readKey).not.toHaveBeenCalled();
  });
});

describe('questions from a model', () => {
  it('take one request with the material and the earlier questions', async () => {
    const server = await modelSaying(questionsReply);
    const request = await wanted([notes], {
      scopeId: courseScope(notes.id),
      earlier: [sampleOpenTest()],
    });
    const outcome = await questionsFromModel(request, access(), environment());
    expect(outcome).toMatchObject({
      ok: true,
      value: [{ text: 'Od kiedy biegnie termin?', reference: 'Od doręczenia.' }],
    });
    expect(server.requests).toHaveLength(1);
    const body = server.requests[0]?.body ?? '';
    expect(body).toContain('Termin biegnie od doręczenia.');
    expect(body).toContain('Czym jest');
    expect(body).toContain('Ruch jednostajny');
  });

  it.each<[string, MockAnswer, string]>([
    ['has the wrong shape', says({ questions: [] }), 'unusable-reply'],
    ['refuses the key', { status: 401, body: '{}' }, 'rejected-key'],
    ['is down', { status: 503, body: '' }, 'provider-error'],
  ])('fail once when it %s, and none from the device take their place', async (_, answer, code) => {
    const server = await modelSaying(answer);
    const outcome = await questionsFromModel(await wanted(), access(), environment());
    expect(outcome).toEqual({ ok: false, failure: code });
    expect(server.requests).toHaveLength(1);
  });

  it('stop on Cancel', async () => {
    const server = await modelSaying({ stall: 'before-headers' });
    const controller = new AbortController();
    const request = await wanted();
    const waiting = questionsFromModel(request, access(OPENAI, controller.signal), environment());
    await vi.waitFor(() => expect(server.requests).toHaveLength(1));
    controller.abort();
    expect(await waiting).toEqual({ ok: false, failure: 'cancelled' });
  });
});

describe('a grade from a model', () => {
  const answer = { question: sampleQuestion(), text: 'Droga przez czas.', locale: 'pl' } as const;

  it('takes one request with the question, the reference and the answer', async () => {
    const server = await modelSaying(gradeReply);
    expect(await gradeWithModel(answer, access(), environment())).toEqual({
      ok: true,
      value: { by: 'model', score: 72, right: ['Dobry termin.'], missing: ['Brak organu.'] },
    });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.body).toContain('Droga przez czas.');
  });

  it('is not guessed from a reply without a score', async () => {
    const server = await modelSaying(says({ score: 'dobrze' }));
    const outcome = await gradeWithModel(answer, access(), environment());
    expect(outcome).toEqual({ ok: false, failure: 'unusable-reply' });
    expect(server.requests).toHaveLength(1);
  });

  it('is refused for an answer with the key, or a piece of it, and nothing is sent', async () => {
    const server = await modelSaying(gradeReply);
    for (const text of [`Mój klucz: ${KEY}`, `${KEY.slice(3, 9)}\n${KEY.slice(9, 15)}`]) {
      const outcome = await gradeWithModel({ ...answer, text }, access(), environment());
      expect(outcome).toEqual({ ok: false, failure: 'pasted-key' });
      expect(piecesIn(JSON.stringify([outcome, printed]), KEY)).toEqual([]);
    }
    expect(server.requests).toEqual([]);
  });

  it('is not asked for offline, where the keychain stays closed too', async () => {
    const server = await modelSaying(gradeReply);
    const offline = environment({ isOnline: () => false });
    expect(await gradeWithModel(answer, access(), offline)).toEqual({
      ok: false,
      failure: 'offline',
    });
    expect(offline.readKey).not.toHaveBeenCalled();
    expect(server.requests).toEqual([]);
  });

  it('comes from a model on this computer without internet and without a key', async () => {
    const server = await modelSaying(gradeReply);
    const offline = environment({ isOnline: () => false });
    expect(await gradeWithModel(answer, access(OLLAMA), offline)).toMatchObject({ ok: true });
    expect(offline.readKey).not.toHaveBeenCalled();
    expect(server.requests).toHaveLength(1);
  });
});

describe('an answer that nobody sends', () => {
  it('is checked for the key of the provider, because it goes to SQLite', async () => {
    const { readKey } = environment();
    expect(await hasPastedKey(OPENAI, `To ${KEY}`, readKey)).toBe(true);
    expect(await hasPastedKey(OPENAI, 'Droga przez czas.', readKey)).toBe(false);
  });

  it('leaves the keychain alone without a provider, and does not wait for a locked one', async () => {
    const { readKey } = environment();
    expect(await hasPastedKey(null, `To ${KEY}`, readKey)).toBe(false);
    expect(readKey).not.toHaveBeenCalled();
    const locked = async () => {
      throw new Error('locked');
    };
    expect(await hasPastedKey(OPENAI, 'Droga.', locked)).toBe(false);
  });
});

it('saves a test made of questions from the device', async () => {
  const outcome = await questionsFromDevice(await wanted([notes]));
  if (!outcome.ok) throw new Error('expected questions');
  const answers = outcome.value.map((question) =>
    sampleAnswer({ question, text: '', grade: { by: 'self', verdict: 'partial' } }),
  );
  const test = sampleOpenTest(1, { answers, madeBy: 'device' });
  expect(await saveOpenTest(database, test)).toEqual(test);
});
