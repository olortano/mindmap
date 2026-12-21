import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { termCardId } from '../domain/cards/cards';
import type { Subject } from '../domain/knowledge/subject';
import type { CardProgress } from '../domain/progress/card-progress';
import { keyAccountOf, type ProviderSettings } from '../domain/tutor/provider';
import type { TutorData } from '../domain/tutor/thread';
import { starterSubjects } from '../kb/starter-subjects';
import { ApiKeySecret } from '../secrets/api-key-secret';
import { saveProvider } from '../storage/tutor';
import { fixedClock } from '../testing/fixed-clock';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { type MockAiServer, type MockAnswer, mockAiServer } from '../testing/mock-ai-server';
import { seededRandom } from '../testing/seeded-random';
import type { TutorUpdate } from './app-state';
import { answerQuiz, askTutor, testConnection } from './tutor-session';
import { currentThread, pendingMessage, quizOf, topicChips, withTutorChanges } from './tutor-state';

/** A key with no prefix that `redactApiKeys` knows, as a custom server may hand out. */
const KEY = 'mm-local-test-7f3a9c2e1b5d';
const THREAD_ID = '5e2a9d04-7b3c-4d18-a6f1-83c0b5e7f942';
const QUESTION = 'Co to jest mediana?';
const ANSWER = 'Mediana dzieli uporządkowane dane na dwie równe części.';

function statistics(): Subject {
  const subject = starterSubjects().find(({ id }) => id === 'statistics');
  if (subject === undefined) throw new Error('Expected the starter subject');
  return subject;
}

const reply = (text: string): MockAnswer => ({
  body: JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }),
});

const servers: MockAiServer[] = [];
let printed: string[];

beforeEach(() => {
  printed = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...values) => {
      printed.push(values.map(String).join(' '));
    });
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

/** The app around the Tutor: SQLite, a keychain with one key, and what the screen was told. */
async function tutorApp(answer: MockAnswer | (() => MockAnswer)) {
  const server = await mockAiServer(answer);
  servers.push(server);
  const settings: ProviderSettings = {
    provider: 'custom',
    model: 'some-model',
    baseUrl: `${server.url}/v1`,
  };
  const keychain = new Map([[keyAccountOf(settings), KEY]]);
  const database = inMemoryDatabase();
  await saveProvider(database, settings);
  const subject = statistics();
  const clock = fixedClock('2026-12-20T10:00:00Z');
  const reports: TutorUpdate[] = [];
  let tutor: TutorData = { provider: settings, threads: [] };
  let progress: readonly CardProgress[] = [];
  const io = {
    database,
    readKey: async (account: string) => {
      const key = keychain.get(account);
      return key === undefined ? null : new ApiKeySecret(key);
    },
    isOnline: () => true,
    now: clock.now,
    random: seededRandom(3),
    newId: () => THREAD_ID,
    report: (update: TutorUpdate) => {
      reports.push(update);
      if (update.type === 'tutor-changed') tutor = withTutorChanges(tutor, update.changes);
      if (update.type === 'tutor-reviewed') progress = [...progress, update.progress];
    },
  };
  const thread = () => currentThread(tutor, subject.id);
  const turn = () => ({ subject, locale: 'pl' as const, settings, thread: thread(), progress });
  const ask = (text: string, signal = new AbortController().signal) =>
    askTutor(turn(), 'question', text, io, signal);
  const steps = () =>
    reports.flatMap((update) =>
      update.type === 'tutor' && update.action.type === 'exchange' ? [update.action.exchange] : [],
    );
  const sent = () =>
    reports.filter((update) => update.type === 'tutor' && update.action.type === 'sent').length;
  return { server, database, subject, io, reports, turn, thread, ask, steps, sent };
}

describe('a question', () => {
  it('is saved before the request, and the answer pins the topic the model names', async () => {
    const app = await tutorApp(reply(`topic: descriptive-statistics\n${ANSWER}`));
    await app.ask(QUESTION);

    const rows = await app.database.select<{ role: string; text: string }[]>(
      'SELECT role, text FROM tutor_messages ORDER BY sent_at',
    );
    expect(rows).toEqual([
      { role: 'student', text: QUESTION },
      { role: 'tutor', text: ANSWER },
    ]);
    expect(app.thread()?.topic?.topicId).toBe('descriptive-statistics');
    expect(app.steps().map(({ step }) => step)).toEqual(['saving', 'asking', 'saving', 'idle']);
    expect(app.sent()).toBe(1);
    expect(app.server.requests).toHaveLength(1);
    expect(app.server.requests[0]?.body).toContain(QUESTION);
  });

  it('offers two or three topics when the answer names none', async () => {
    const app = await tutorApp(reply('Dobre pytanie. Zacznijmy od tego, co już wiesz.'));
    await app.ask('Od czego zacząć powtórkę przed egzaminem?');

    expect(app.thread()?.topic).toBeNull();
    const chips = topicChips(app.subject, app.thread(), 'pl');
    expect(chips?.kind).toBe('fallback');
    expect(chips?.topicIds.length).toBeGreaterThanOrEqual(2);
    expect(chips?.topicIds.length).toBeLessThanOrEqual(3);
  });

  it.each([
    ['whole', `Mój klucz to ${KEY}, co dalej?`],
    ['broken over lines', `${KEY.slice(0, 11)}\n${KEY.slice(11)}`],
    ['in part', `czy ${KEY.slice(8, 20)} jest dobry?`],
  ])('with the saved key %s is neither saved nor sent', async (_, text) => {
    const app = await tutorApp(reply(ANSWER));
    await app.ask(text);

    expect(app.steps()).toEqual([{ step: 'failed', failure: 'pasted-key' }]);
    expect(app.sent()).toBe(0);
    expect(await app.database.select('SELECT * FROM tutor_threads')).toEqual([]);
    expect(await app.database.select('SELECT * FROM tutor_messages')).toEqual([]);
    expect(app.server.requests).toEqual([]);
    expect(JSON.stringify([app.reports, printed])).not.toContain(KEY.slice(8, 16));
  });

  it('waits after a cancel, and asking again sends it without a second copy', async () => {
    let isStalled = true;
    const app = await tutorApp(() =>
      isStalled ? { stall: 'before-headers' } : reply(`topic: descriptive-statistics\n${ANSWER}`),
    );
    const request = new AbortController();
    const asking = app.ask(QUESTION, request.signal);
    await vi.waitFor(() => expect(app.server.requests).toHaveLength(1));
    request.abort();
    await asking;
    expect(app.steps().at(-1)).toEqual({ step: 'idle' });

    const pending = pendingMessage(app.thread());
    if (pending === null) throw new Error('Expected the question to wait');
    isStalled = false;
    await askTutor(app.turn(), pending.request, pending.text, app.io, new AbortController().signal);
    const rows = await app.database.select<{ role: string }[]>(
      'SELECT role FROM tutor_messages ORDER BY sent_at',
    );
    expect(rows.map(({ role }) => role)).toEqual(['student', 'tutor']);
    expect(app.sent()).toBe(1);
  });
});

describe('a repeated question', () => {
  it('starts a quiz without a request, and a wrong answer becomes a review card', async () => {
    const app = await tutorApp(reply(`topic: descriptive-statistics\n${ANSWER}`));
    await app.ask(QUESTION);
    await app.ask(QUESTION);

    expect(app.server.requests).toHaveLength(1);
    const quiz = quizOf(app.thread());
    expect(quiz?.position).toBe(0);
    const [question] = quiz?.quiz.questions ?? [];
    const wrong = question?.optionIds.find((id) => id !== question.termId);
    if (question === undefined || wrong === undefined) throw new Error('Expected a quiz');

    await answerQuiz(app.turn(), 0, wrong, app.io);
    const cards = await app.database.select<{ card_id: string }[]>(
      'SELECT card_id FROM card_progress WHERE subject_id = ?',
      ['statistics'],
    );
    expect(cards).toEqual([{ card_id: termCardId(question.termId) }]);
    expect(app.reports).toContainEqual({
      type: 'tutor-reviewed',
      progress: expect.objectContaining({ cardId: termCardId(question.termId) }),
    });
    expect(quizOf(app.thread())?.position).toBe(1);
    expect(app.steps().at(-1)).toEqual({ step: 'idle' });
  });
});

describe('testing the connection', () => {
  it('tries a typed key before it is saved, and the saved one otherwise', async () => {
    const app = await tutorApp(reply('OK'));
    const { settings } = app.turn();
    const signal = new AbortController().signal;
    expect(
      await testConnection(settings, new ApiKeySecret('typed-key-0123456789'), app.io, signal),
    ).toBe('ok');
    expect(await testConnection(settings, null, app.io, signal)).toBe('ok');
    const keys = app.server.requests.map(({ headers }) => headers.authorization);
    expect(keys).toEqual(['Bearer typed-key-0123456789', `Bearer ${KEY}`]);
    expect(await app.database.select('SELECT * FROM tutor_messages')).toEqual([]);
  });
});
