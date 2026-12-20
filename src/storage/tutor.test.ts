import { beforeEach, describe, expect, it } from 'vitest';
import type { ProviderSettings } from '../domain/tutor/provider';
import type { PinnedTopic, Quiz, TutorMessage, TutorThread } from '../domain/tutor/thread';
import { inMemoryDatabase } from '../testing/in-memory-database';
import type { LocalDatabase } from './database';
import { importProvider, importThread, readTutor, saveProvider, saveTutorChange } from './tutor';

const NOW = 1_767_225_600_123;
const THREAD_ID = '0b9f3c52-6d1e-4c8a-9f07-2a5d8e41c3b6';
const OTHER_ID = 'c41d7e90-15ab-4f32-8b6e-97f0a2d35e18';
/** Made up, in the format of a real one. */
const API_KEY = `sk-proj-${'Ab1'.repeat(12)}`;

const thread = (change: Partial<TutorThread> = {}): TutorThread => ({
  id: THREAD_ID,
  subjectId: 'microeconomics',
  startedAt: NOW,
  topic: null,
  messages: [],
  quizzes: [],
  ...change,
});

const question = (text: string, sentAt: number): TutorMessage => ({
  role: 'student',
  request: 'question',
  text,
  sentAt,
});
const answer = (text: string, sentAt: number): TutorMessage => ({
  role: 'tutor',
  request: null,
  text,
  sentAt,
});
const button = (request: 'simpler' | 'example' | 'analogy', sentAt: number): TutorMessage => ({
  role: 'student',
  request,
  text: '',
  sentAt,
});

const quiz = (askedAt: number, chosenIds: readonly (string | null)[] = [null, null]): Quiz => ({
  askedAt,
  questions: [
    {
      termId: 'demand',
      optionIds: ['supply', 'demand', 'elasticity', 'price'],
      chosenId: chosenIds[0] ?? null,
    },
    { termId: 'price', optionIds: ['price', 'demand'], chosenId: chosenIds[1] ?? null },
  ],
});

const CLOUD: ProviderSettings = { provider: 'openai', model: 'gpt-5.2', baseUrl: null };
const LOCAL: ProviderSettings = {
  provider: 'ollama',
  model: 'llama3.2:3b',
  baseUrl: 'http://localhost:11434/v1',
};

let database: LocalDatabase;
beforeEach(() => {
  database = inMemoryDatabase();
});

const start = (started: TutorThread = thread()) =>
  saveTutorChange(database, { type: 'start-thread', thread: started });
const add = (message: TutorMessage, threadId = THREAD_ID) =>
  saveTutorChange(database, { type: 'add-message', threadId, message });
const pin = (topic: PinnedTopic, threadId = THREAD_ID) =>
  saveTutorChange(database, { type: 'pin-topic', threadId, topic });
const ask = (asked: Quiz, threadId = THREAD_ID) =>
  saveTutorChange(database, { type: 'start-quiz', threadId, quiz: asked });
const choose = (askedAt: number, position: number, chosenId: string, threadId = THREAD_ID) =>
  saveTutorChange(database, { type: 'answer-quiz', threadId, askedAt, position, chosenId });
const threads = async () => (await readTutor(database)).threads;

it('starts empty', async () => {
  expect(await readTutor(database)).toEqual({ provider: null, threads: [] });
});

describe('changes of a thread', () => {
  it('reads back what each one saved', async () => {
    const pinned = thread({ id: OTHER_ID, topic: { topicId: 'market', pinnedAt: NOW } });
    await start(pinned);
    await start();
    expect(await threads()).toEqual([thread(), pinned]);

    const messages = [
      question('Czym jest popyt? 🤔 "Żółć"', NOW + 1),
      answer('Popyt to…\n\n- ilość', NOW + 2),
      button('simpler', NOW + 3),
      button('example', NOW + 4),
      button('analogy', NOW + 5),
    ];
    for (const message of messages) await add(message);
    await pin({ topicId: 'demand', pinnedAt: NOW + 2 });
    await ask(quiz(NOW + 6));
    await choose(NOW + 6, 1, 'demand');
    expect(await threads()).toEqual([
      thread({
        topic: { topicId: 'demand', pinnedAt: NOW + 2 },
        messages,
        quizzes: [quiz(NOW + 6, [null, 'demand'])],
      }),
      pinned,
    ]);
  });

  it('have no second effect when repeated', async () => {
    await start();
    const steps = [
      () => add(question('Czym jest popyt?', NOW + 1)),
      () => pin({ topicId: 'demand', pinnedAt: NOW + 1 }),
      () => ask(quiz(NOW + 2)),
      () => choose(NOW + 2, 0, 'demand'),
      () => start(),
      () => ask(quiz(NOW + 2)),
      () => add(question('Inny tekst', NOW + 1)),
    ];
    for (const step of steps) {
      await step();
      const once = await threads();
      await step();
      expect(await threads()).toEqual(once);
    }
    expect(await threads()).toEqual([
      thread({
        topic: { topicId: 'demand', pinnedAt: NOW + 1 },
        messages: [question('Czym jest popyt?', NOW + 1)],
        quizzes: [quiz(NOW + 2, ['demand', null])],
      }),
    ]);
  });

  it.each<[string, () => Promise<void>]>([
    ['start-thread', () => start(thread({ id: OTHER_ID }))],
    ['add-message', () => add(button('simpler', NOW + 9))],
    ['pin-topic', () => pin({ topicId: 'demand', pinnedAt: NOW })],
    ['start-quiz', () => ask(quiz(NOW + 9))],
    ['answer-quiz', () => choose(NOW, 0, 'price')],
  ])('%s takes one statement', async (_type, change) => {
    const real = database;
    await start();
    await ask(quiz(NOW));
    let statements = 0;
    database = {
      ...real,
      execute: (query, values) => {
        statements += 1;
        return real.execute(query, values);
      },
    };
    await change();
    expect(statements).toBe(1);
  });

  it('keeps the first answer to a question', async () => {
    await start();
    await ask(quiz(NOW + 1));
    await choose(NOW + 1, 0, 'price');
    await choose(NOW + 1, 0, 'demand');
    expect((await threads())[0]?.quizzes).toEqual([quiz(NOW + 1, ['price', null])]);
  });

  it('moves the pin to another topic', async () => {
    await start();
    await pin({ topicId: 'demand', pinnedAt: NOW + 1 });
    await pin({ topicId: 'supply', pinnedAt: NOW + 2 });
    expect((await threads())[0]?.topic).toEqual({ topicId: 'supply', pinnedAt: NOW + 2 });
  });

  it('leave other threads and quizzes alone', async () => {
    const other = thread({ id: OTHER_ID, startedAt: NOW + 1 });
    await start();
    await start(other);
    for (const id of [THREAD_ID, OTHER_ID]) {
      await ask(quiz(NOW + 1), id);
      await ask(quiz(NOW + 2), id);
    }
    await pin({ topicId: 'demand', pinnedAt: NOW });
    await choose(NOW + 2, 0, 'demand');
    expect(await threads()).toEqual([
      thread({
        topic: { topicId: 'demand', pinnedAt: NOW },
        quizzes: [quiz(NOW + 1), quiz(NOW + 2, ['demand', null])],
      }),
      { ...other, quizzes: [quiz(NOW + 1), quiz(NOW + 2)] },
    ]);
  });

  it('refuses to start a thread with content that one statement would drop', async () => {
    await expect(start(thread({ messages: [question('?', NOW)] }))).rejects.toThrow(RangeError);
    await expect(start(thread({ quizzes: [quiz(NOW)] }))).rejects.toThrow(RangeError);
    expect(await threads()).toEqual([]);
  });

  it('never saves an API key pasted into a message', async () => {
    await start();
    await add(question(`Mój klucz to ${API_KEY}`, NOW + 1));
    const rows = await database.select<object[]>('SELECT text FROM tutor_messages');
    expect(rows).toEqual([{ text: 'Mój klucz to [REDACTED]' }]);
  });
});

it('reads threads by start and id, messages and quizzes by time, questions by position', async () => {
  const ids = ['b', 'a', 'c'].map((letter) => `${letter}${THREAD_ID.slice(1)}`);
  const [second = '', first = '', last = ''] = ids;
  await start(thread({ id: last, startedAt: NOW + 1 }));
  await start(thread({ id: second }));
  await start(thread({ id: first }));
  for (const time of [30, 4, 200]) {
    await add(question(`${time}`, time), second);
    await ask(quiz(time), second);
  }
  const read = await threads();
  expect(read.map(({ id }) => id)).toEqual([first, second, last]);
  expect(read[1]?.messages.map(({ sentAt }) => sentAt)).toEqual([4, 30, 200]);
  expect(read[1]?.quizzes).toEqual([quiz(4), quiz(30), quiz(200)]);
});

describe('provider settings', () => {
  it('are one row that the last save replaces', async () => {
    await saveProvider(database, CLOUD);
    expect((await readTutor(database)).provider).toEqual(CLOUD);
    await saveProvider(database, LOCAL);
    await saveProvider(database, LOCAL);
    expect((await readTutor(database)).provider).toEqual(LOCAL);
    expect(await database.select<object[]>('SELECT id FROM tutor_provider')).toEqual([{ id: 1 }]);
  });

  it.each<ProviderSettings>([
    { provider: 'openai', model: 'm', baseUrl: null },
    { provider: 'xai', model: 'm', baseUrl: null },
    { provider: 'anthropic', model: 'm', baseUrl: null },
    { provider: 'gemini', model: 'm', baseUrl: null },
    { provider: 'openrouter', model: `a/${'m'.repeat(198)}`, baseUrl: null },
    { provider: 'ollama', model: 'm', baseUrl: 'http://127.0.0.1/v1' },
    { provider: 'lm-studio', model: 'm', baseUrl: 'http://localhost:1234' },
    { provider: 'custom', model: 'm', baseUrl: 'https://example.com:8443/api/v1' },
    { provider: 'custom', model: 'm', baseUrl: 'http://localhost:8080/v1' },
  ])('of %j fit the schema', async (settings) => {
    await saveProvider(database, settings);
    expect((await readTutor(database)).provider).toEqual(settings);
  });

  it.each([
    ['saveProvider', saveProvider],
    ['importProvider', importProvider],
  ])('%s leaves no trace of a stray API key', async (_name, save) => {
    const sent: unknown[] = [];
    const spied: LocalDatabase = {
      ...database,
      execute: (query, values) => {
        sent.push(query, values);
        return database.execute(query, values);
      },
    };
    const careless = { ...LOCAL, apiKey: API_KEY };
    await save(spied, careless);
    expect(JSON.stringify(sent)).not.toContain(API_KEY);
    expect((await readTutor(database)).provider).toEqual(LOCAL);
    const rows = await database.select<object[]>('SELECT * FROM tutor_provider');
    expect(JSON.stringify(rows)).not.toContain(API_KEY);
  });

  it.each<[string, object]>([
    ['a key as the model', { model: API_KEY }],
    ['a key in the address', { provider: 'custom', baseUrl: `https://example.com/${API_KEY}` }],
    ['plain HTTP to another computer', { provider: 'custom', baseUrl: 'http://example.com/v1' }],
    ['a local provider without an address', { baseUrl: null }],
    ['an unknown provider', { provider: 'skynet' }],
  ])('with %s throw before any SQL and without repeating the value', async (_name, change) => {
    const untouchable: LocalDatabase = {
      ...database,
      execute: () => {
        throw new Error('reached SQL');
      },
    };
    const invalid = { ...LOCAL, ...change } as ProviderSettings;
    const error: unknown = await saveProvider(untouchable, invalid).catch((reason) => reason);
    expect(String(error)).toMatch(/(?:provider|model|baseUrl): (?:bad-format|out-of-range)/);
    expect(String(error)).not.toContain(API_KEY);
  });
});

describe('an import', () => {
  const full = thread({
    topic: { topicId: 'demand', pinnedAt: NOW + 5 },
    messages: [question('Czym jest popyt?', NOW + 1), answer('To…', NOW + 2)],
    quizzes: [quiz(NOW + 3, ['demand', null])],
  });

  it('adds a missing thread with everything in it, and nothing the second time', async () => {
    await importThread(database, full);
    expect(await threads()).toEqual([full]);
    await importThread(database, full);
    expect(await threads()).toEqual([full]);
  });

  it.each<[string, PinnedTopic | null, PinnedTopic | null, 'local' | 'incoming']>([
    ['a later pin', { topicId: 'a', pinnedAt: 5 }, { topicId: 'b', pinnedAt: 6 }, 'incoming'],
    ['an earlier pin', { topicId: 'a', pinnedAt: 5 }, { topicId: 'b', pinnedAt: 4 }, 'local'],
    [
      'a pin at the same time',
      { topicId: 'a', pinnedAt: 5 },
      { topicId: 'b', pinnedAt: 5 },
      'local',
    ],
    ['a pin where there was none', null, { topicId: 'b', pinnedAt: 0 }, 'incoming'],
    ['no pin where there was one', { topicId: 'a', pinnedAt: 0 }, null, 'local'],
  ])('of %s keeps the later of both', async (_name, local, incoming, winner) => {
    await start(thread({ topic: local }));
    await importThread(database, thread({ topic: incoming }));
    expect((await threads())[0]?.topic).toEqual(winner === 'local' ? local : incoming);
  });

  it('unites messages and quizzes and overwrites none', async () => {
    await importThread(database, full);
    const added = [question('Nowe', NOW), button('simpler', NOW + 9)];
    await importThread(
      database,
      thread({
        subjectId: 'statistics',
        startedAt: 0,
        messages: [question('Podmienione', NOW + 1), ...added],
        quizzes: [quiz(NOW + 7, ['price', null])],
      }),
    );
    expect(await threads()).toEqual([
      {
        ...full,
        messages: [added[0], ...full.messages, added[1]],
        quizzes: [...full.quizzes, quiz(NOW + 7, ['price', null])],
      },
    ]);
  });

  it('fills in an unanswered question and keeps an answer', async () => {
    await importThread(database, full);
    await importThread(database, thread({ quizzes: [quiz(NOW + 3, ['supply', 'price'])] }));
    await importThread(database, thread({ quizzes: [quiz(NOW + 3, [null, null])] }));
    expect((await threads())[0]?.quizzes).toEqual([quiz(NOW + 3, ['demand', 'price'])]);
  });

  it('adds the questions that a quiz here lacks', async () => {
    const [first] = quiz(NOW).questions;
    if (first === undefined) throw new Error('expected a question');
    await importThread(database, thread({ quizzes: [{ askedAt: NOW, questions: [first] }] }));
    await importThread(database, thread({ quizzes: [quiz(NOW)] }));
    expect((await threads())[0]?.quizzes).toEqual([quiz(NOW)]);
  });

  it('takes no answer from a different question at the same place', async () => {
    const [first, second] = quiz(NOW).questions;
    if (first === undefined || second === undefined) throw new Error('expected two questions');
    await importThread(database, thread({ quizzes: [quiz(NOW)] }));
    const different = [
      { termId: 'cost', optionIds: ['cost', 'demand'], chosenId: 'cost' },
      { termId: 'demand', optionIds: ['price', 'demand'], chosenId: 'demand' },
    ];
    await importThread(database, thread({ quizzes: [{ askedAt: NOW, questions: different }] }));
    expect((await threads())[0]?.quizzes).toEqual([quiz(NOW)]);
  });

  it('takes provider settings only when none are stored here', async () => {
    await importProvider(database, LOCAL);
    expect((await readTutor(database)).provider).toEqual(LOCAL);
    await importProvider(database, CLOUD);
    expect((await readTutor(database)).provider).toEqual(LOCAL);
  });

  it('leaves out a custom address on the internet, but not one on this computer', async () => {
    const custom = { provider: 'custom', model: 'm' } as const;
    await importProvider(database, { ...custom, baseUrl: 'https://llm.example.com/v1' });
    expect((await readTutor(database)).provider).toBeNull();
    await importProvider(database, { ...custom, baseUrl: 'http://127.0.0.1:8080/v1' });
    expect((await readTutor(database)).provider).toMatchObject(custom);
  });
});

it('refuses a message after the year 9999 and stays readable', async () => {
  const startedAt = 253_402_300_799_999;
  await importThread(database, thread({ startedAt, topic: null, messages: [], quizzes: [] }));
  await expect(
    saveTutorChange(database, {
      type: 'add-message',
      threadId: THREAD_ID,
      message: { role: 'student', request: 'question', text: 'x', sentAt: startedAt + 1 },
    }),
  ).rejects.toThrow('CHECK constraint failed');
  expect((await threads())[0]).toMatchObject({ startedAt, messages: [] });
});

describe('the schema', () => {
  const LAST_TIME = 253_402_300_799_999;
  type Values = Record<string, string | number | null>;
  const GOOD: Record<string, Values> = {
    tutor_provider: {
      id: 1,
      provider: 'custom',
      model: 'm',
      base_url: 'https://example.com/v1',
    },
    tutor_threads: { id: 'new', subject_id: 's', started_at: 0, topic_id: 't', pinned_at: 0 },
    tutor_messages: {
      thread_id: THREAD_ID,
      sent_at: 0,
      role: 'student',
      request: 'question',
      text: '?',
    },
    tutor_quiz_questions: {
      thread_id: THREAD_ID,
      asked_at: 0,
      position: 0,
      term_id: 'a',
      option_ids: '["a","b"]',
      chosen_id: 'b',
    },
  };
  const insert = (table: string, change: Values) => {
    const row = { ...GOOD[table], ...change };
    const columns = Object.keys(row);
    return database.execute(
      `INSERT INTO ${table} (${columns.join()}) VALUES (${columns.map(() => '?').join()})`,
      Object.values(row),
    );
  };
  const countRows = async (table: string) =>
    (await database.select<object[]>(`SELECT * FROM ${table}`)).length;

  // Each refused row stands next to the closest one that is fine.
  it.each<[string, Values, Values]>([
    ['tutor_provider', { id: 2 }, {}],
    ['tutor_provider', { provider: 'skynet' }, {}],
    ['tutor_provider', { model: '' }, { model: 'm' }],
    ['tutor_provider', { model: 'm'.repeat(201) }, { model: 'm'.repeat(200) }],
    ['tutor_provider', { base_url: null }, { provider: 'openai', base_url: null }],
    ['tutor_provider', { provider: 'openai' }, { provider: 'gemini', base_url: null }],
    ['tutor_provider', { provider: 'xai', base_url: 'http://localhost:1/v1' }, {}],
    ['tutor_provider', { provider: 'ollama', base_url: null }, {}],
    [
      'tutor_provider',
      { provider: 'ollama' },
      { provider: 'ollama', base_url: 'http://localhost:11434/v1' },
    ],
    [
      'tutor_provider',
      { provider: 'lm-studio', base_url: 'http://192.168.0.2:1234/v1' },
      { provider: 'lm-studio', base_url: 'http://127.0.0.1:1234/v1' },
    ],
    [
      'tutor_provider',
      { base_url: 'http://localhost.example.com/v1' },
      { base_url: 'http://localhost/v1' },
    ],
    ['tutor_provider', { base_url: 'http://example.com/v1' }, {}],
    ['tutor_provider', { base_url: 'https://me:secret@example.com/v1' }, {}],
    ['tutor_provider', { base_url: 'https://example.com/v1?key=secret' }, {}],
    ['tutor_provider', { base_url: 'https://example.com/v1#secret' }, {}],
    ['tutor_provider', { base_url: 'https://example.com/v1 secret' }, {}],
    ['tutor_threads', { id: null }, {}],
    ['tutor_threads', { id: THREAD_ID }, { id: OTHER_ID }],
    ['tutor_threads', { started_at: -1 }, { started_at: 0 }],
    ['tutor_threads', { started_at: 0.5 }, { started_at: 1 }],
    ['tutor_threads', { started_at: LAST_TIME + 1 }, { started_at: LAST_TIME }],
    ['tutor_threads', { pinned_at: LAST_TIME + 1 }, { pinned_at: LAST_TIME }],
    ['tutor_threads', { pinned_at: -1 }, { pinned_at: 0 }],
    ['tutor_threads', { pinned_at: null }, { pinned_at: null, topic_id: null }],
    ['tutor_threads', { topic_id: null }, {}],
    ['tutor_messages', { thread_id: OTHER_ID }, {}],
    ['tutor_messages', { sent_at: -1 }, { sent_at: 0 }],
    ['tutor_messages', { sent_at: LAST_TIME + 1 }, { sent_at: LAST_TIME }],
    ['tutor_messages', { role: 'system', request: null }, { role: 'tutor', request: null }],
    ['tutor_messages', { request: 'poem', text: '' }, { request: 'analogy', text: '' }],
    ['tutor_messages', { request: null }, { role: 'tutor', request: null }],
    ['tutor_messages', { role: 'tutor' }, {}],
    ['tutor_messages', { role: 'tutor', request: 'simpler', text: '' }, {}],
    ['tutor_messages', { text: '' }, { request: 'simpler', text: '' }],
    ['tutor_messages', { role: 'tutor', request: null, text: '' }, {}],
    ['tutor_messages', { request: 'example' }, { request: 'example', text: '' }],
    ['tutor_messages', { text: null }, {}],
    ['tutor_quiz_questions', { thread_id: OTHER_ID }, {}],
    ['tutor_quiz_questions', { asked_at: -1 }, { asked_at: 0 }],
    ['tutor_quiz_questions', { asked_at: LAST_TIME + 1 }, { asked_at: LAST_TIME }],
    ['tutor_quiz_questions', { position: -1 }, { position: 0 }],
    ['tutor_quiz_questions', { option_ids: 'a, b' }, {}],
    ['tutor_quiz_questions', { option_ids: '{"a":1,"b":2}' }, {}],
    [
      'tutor_quiz_questions',
      { option_ids: '["a"]', chosen_id: null },
      { option_ids: '["a","b"]', chosen_id: null },
    ],
    [
      'tutor_quiz_questions',
      { option_ids: '["a","b","c","d","e"]' },
      { option_ids: '["a","b","c","d"]' },
    ],
    ['tutor_quiz_questions', { term_id: 'c' }, { term_id: 'b' }],
    ['tutor_quiz_questions', { chosen_id: 'c' }, { chosen_id: 'a' }],
    ['tutor_quiz_questions', { option_ids: '["a-b","b"]' }, {}],
  ])('%s refuses %j and accepts %j', async (table, bad, good) => {
    await start();
    const before = await countRows(table);
    await expect(insert(table, bad)).rejects.toThrow(
      /constraint failed|cannot store REAL|malformed JSON/,
    );
    expect(await countRows(table)).toBe(before);
    await insert(table, good);
    expect(await countRows(table)).toBe(before + 1);
  });

  it.each([
    ['tutor_messages', { sent_at: 1 }],
    ['tutor_quiz_questions', { position: 1 }],
    ['tutor_quiz_questions', { asked_at: 1 }],
  ])('%s refuses the same key twice', async (table, next) => {
    await start();
    await insert(table, {});
    await expect(insert(table, {})).rejects.toThrow('UNIQUE constraint failed');
    await insert(table, next);
    expect(await countRows(table)).toBe(2);
  });
});

describe('a damaged file', () => {
  it.each([
    ["UPDATE tutor_provider SET base_url = 'http://example.com'", 'provider.baseUrl'],
    ['UPDATE tutor_threads SET pinned_at = NULL', 'threads[0].topic.pinnedAt'],
    ["UPDATE tutor_messages SET role = 'system'", 'threads[0].messages[0].role'],
    ["UPDATE tutor_messages SET text = ''", 'threads[0].messages[0].text'],
    [`UPDATE tutor_quiz_questions SET option_ids = '["a"]'`, 'quizzes[0].questions[0].optionIds'],
    ["UPDATE tutor_quiz_questions SET chosen_id = 'cost'", 'quizzes[0].questions[0].chosenId'],
    ["UPDATE tutor_quiz_questions SET option_ids = 'a, b'", 'JSON'],
    ['DELETE FROM tutor_quiz_questions WHERE position = 0', 'without question 0'],
  ])('is reported instead of read: %s', async (damage, named) => {
    await saveProvider(database, LOCAL);
    await start(thread({ topic: { topicId: 'demand', pinnedAt: NOW } }));
    await add(question('Czym jest popyt?', NOW));
    await ask(quiz(NOW));
    await database.execute('PRAGMA ignore_check_constraints = ON');
    await database.execute(damage);
    await expect(readTutor(database)).rejects.toThrow(named);
  });
});

it('is added without touching what an older version saved', async () => {
  const older = inMemoryDatabase({
    '0005_organizer.sql': `
      INSERT INTO settings VALUES ('locale', 'pl');
      INSERT INTO subjects VALUES ('physics', '{"id":"physics"}');
      INSERT INTO card_progress VALUES
        ('physics', 'exercise:average-speed', 0.30000000000000004, 1, 2.3065, 2.5, 1767225600123);
      INSERT INTO exercise_attempts VALUES
        ('physics', 'average-speed', 1767225600123, 3, 2.5, 'm/s', 'wrong-value', 2,
         'exercise:average-speed');
      INSERT INTO organizer_entries VALUES
        ('${OTHER_ID}', NULL, 'exam', 'sala 12', '2026-12-25', '10:00', 60, 0, 1767225600123);
      INSERT INTO study_checks VALUES ('2026-12-20', 'topic:physics/motion')`,
  });
  const rowsOf = (table: string) => older.select<object[]>(`SELECT * FROM ${table}`);
  expect(await rowsOf('settings')).toEqual([{ key: 'locale', value: 'pl' }]);
  expect(await rowsOf('subjects')).toEqual([{ id: 'physics', content: '{"id":"physics"}' }]);
  expect(await rowsOf('card_progress')).toEqual([
    {
      subject_id: 'physics',
      card_id: 'exercise:average-speed',
      mastery: 0.1 + 0.2,
      review_count: 1,
      fsrs_stability: 2.3065,
      fsrs_difficulty: 2.5,
      fsrs_reviewed_at: NOW,
    },
  ]);
  expect(await rowsOf('exercise_attempts')).toEqual([
    {
      subject_id: 'physics',
      exercise_id: 'average-speed',
      answered_at: NOW,
      variant: 3,
      answer: 2.5,
      unit: 'm/s',
      outcome: 'wrong-value',
      hints_used: 2,
      card_id: 'exercise:average-speed',
    },
  ]);
  expect(await rowsOf('organizer_entries')).toEqual([
    {
      id: OTHER_ID,
      subject_id: null,
      kind: 'exam',
      note: 'sala 12',
      due_date: '2026-12-25',
      due_time: '10:00',
      weight: 60,
      is_completed: 0,
      updated_at: NOW,
    },
  ]);
  expect(await rowsOf('study_checks')).toEqual([
    { day: '2026-12-20', task_id: 'topic:physics/motion' },
  ]);
  expect(await readTutor(older)).toEqual({ provider: null, threads: [] });
});
