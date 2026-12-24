import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiEnvironment } from '../ai/ask-model';
import { buildDeviceMap } from '../domain/course/device-map';
import type { ListedTopic, TopicRecord } from '../domain/course/topic';
import type { StudySubject } from '../domain/kb-intake/study-set';
import type { Topic } from '../domain/knowledge/subject';
import type { OpenQuestion } from '../domain/open-test/open-test';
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
  type ReceivedRequest,
} from '../testing/mock-ai-server';
import { sampleAnswer, sampleOpenTest, sampleQuestion } from '../testing/sample-open-tests';
import { sampleStudySet, studySubject } from '../testing/sample-study-set';
import { sampleTopic, topicId } from '../testing/sample-topics';
import { courseScope, kbScope } from './open-test-scope';
import type { TestProgress } from './open-test-state';
import {
  gradeWithModel,
  hasPastedKey,
  type ModelReplies,
  type Outcome,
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
const both = (text: string) => ({ pl: text, en: text });
const sample = studySubject();
/** Its texts say something to ask about. */
const subject: StudySubject = {
  ...sample,
  topics: sample.topics.map((topic) => ({
    ...topic,
    body: both('Ciało zwalnia, gdy działa na nie tarcie.'),
  })),
  glossary: sample.glossary.map((entry) => ({
    ...entry,
    definition: both('Droga podzielona przez czas, w którym ciało ją przebyło.'),
  })),
};

const notes: TopicRecord = sampleTopic(1, {
  map: null,
  files: [
    {
      name: 'notatki.md',
      format: 'markdown',
      pages: [
        {
          number: 1,
          text: '# Odwołanie\n\n## Termin\n\nTermin biegnie od dnia, w którym strona dostała decyzję.\n\n## Organ\n\nSprawę rozpatruje organ wyższego stopnia, jeśli odwołanie jest ważne.',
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
function sentIn(body: string): readonly { about: string; start: string }[] {
  const { messages } = JSON.parse(body) as { messages: { content: string }[] };
  const text = messages.at(-1)?.content ?? '';
  const pattern =
    /^<passage number="\d+">\nAbout: (.+)\n(?:Part of: .+\n)?(?:Terms: .+\n)?(?:Question .+\n)?(.+)/gm;
  return [...text.matchAll(pattern)].map(([, about = '', line = '']) => ({
    about,
    start: line.split(' ').slice(0, 3).join(' '),
  }));
}
/** The requests for questions, without those that check what was written. */
const askedOf = (server: MockAiServer) =>
  server.requests.map(({ body }) => body).filter((body) => sentIn(body).length > 0);
const passagesIn = (body: string) => sentIn(body).map(({ about }) => about);
/** Quotes the passage, so that it is about something in it. A letter stands for the request. */
const questionOf = (start: string, request: number) =>
  `Kiedy „${start}”, wersja ${String.fromCharCode(64 + request)}?`;

function asking(hasQuestion = (_about: string, _request: number) => true) {
  let requests = 0;
  return ({ body }: ReceivedRequest, round = requests + 1): MockAnswer => {
    requests = round;
    return says({
      questions: sentIn(body).flatMap(({ about, start }, index) =>
        hasQuestion(about, requests)
          ? [
              {
                passage: index + 1,
                question: questionOf(start, requests),
                reference: 'Gdy pada deszcz.',
                terms: [],
              },
            ]
          : [],
      ),
    });
  };
}

function subjectOf(count: number): StudySubject {
  const [topic] = subject.topics;
  if (topic === undefined) throw new Error('expected a topic');
  const topics = Array.from({ length: count }, (_, index) => ({
    ...topic,
    id: `t${index}`,
    title: both(`Temat ${index}`),
    body: both(`Punkt P${index} działa, gdy pada deszcz.`),
    glossaryIds: [],
  }));
  return { ...subject, topics, glossary: [], flashcards: [] };
}

const LARGE: StudySubject = {
  ...subjectOf(12),
  glossary: subject.glossary,
  flashcards: sampleStudySet().flashcards.map((card, index) => ({
    ...card,
    question: both(`Kiedy rower ${index} hamuje?`),
    answer: both(`Rower ${index} hamuje, gdy klocki dotykają obręczy.`),
  })),
};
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

async function modelSaying(answer: Parameters<typeof mockAiServer>[0]): Promise<MockAiServer> {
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
  const all = { database, subject, topics, earlier: [], scopeId: null, now: NOW };
  return { ...all, locale: 'pl', ...change };
}

const access = (
  settings: ProviderSettings = OPENAI,
  signal: AbortSignal = new AbortController().signal,
) => ({
  settings,
  signal,
  replies: new Map() as ModelReplies,
  onProgress: (_progress: TestProgress) => undefined as unknown,
});

const abouts = (outcome: Outcome<readonly OpenQuestion[]>) =>
  outcome.ok ? outcome.value.map(({ about }) => about) : outcome.failure;

async function aboutOf(request: QuestionsWanted): Promise<readonly string[]> {
  const outcome = await questionsFromDevice(request);
  return outcome.ok ? outcome.value.map(({ about }) => about) : [];
}

describe('questions from the device', () => {
  it('come from the knowledge base and from the files of the topics, without a request', async () => {
    const server = await modelSaying(asking());
    const about = await aboutOf(await wanted([notes]));
    expect(about).toEqual(expect.arrayContaining(['Motion (pl)', 'speed (pl)', 'Termin', 'Organ']));
    expect(server.requests).toEqual([]);
  });

  it('are about the chosen topic alone', async () => {
    const own = await wanted([notes], { scopeId: courseScope(notes.id) });
    expect(await aboutOf(own)).toEqual(expect.arrayContaining(['Termin', 'Organ']));
    expect(await aboutOf(own)).not.toContain('Motion (pl)');
    const inBase = await aboutOf({ ...own, scopeId: kbScope('motion') });
    expect(inBase).toContain('Motion (pl)');
    expect(inBase).not.toContain('Termin');
  });

  it('use the map of a topic while it is up to date', async () => {
    const plain = sampleTopic(1);
    if (plain.map === null) throw new Error('expected a map');
    const { set } = plain.map;
    const topics = set.subject.topics.map((topic) => ({
      ...topic,
      body: both('Ciało zwalnia, gdy działa na nie tarcie.'),
    }));
    const map = { ...plain.map, set: { ...set, subject: { ...set.subject, topics } } };
    const mapped = { ...plain, map };
    const request = await wanted([mapped], { scopeId: courseScope(mapped.id) });
    const titles = mapped.map?.set.subject.topics.map(({ title }) => title.pl) ?? [];
    expect(await aboutOf(request)).toEqual(expect.arrayContaining(titles));
  });

  it('cover every topic, term and flashcard of the subject once', async () => {
    const outcome = await questionsFromDevice(await wanted([notes], { subject: LARGE }));
    if (!outcome.ok) throw new Error('expected questions');
    const texts = outcome.value.map(({ text }) => text);
    expect(new Set(texts).size).toBe(texts.length);
    const about = outcome.value.map((question) => question.about);
    for (const { title } of LARGE.topics) expect(about).toContain(title.pl);
    for (const { term } of LARGE.glossary) expect(about).toContain(term.pl);
    for (const { question } of LARGE.flashcards) expect(texts).toContain(question.pl);
    expect(texts.join()).not.toMatch(/własnymi słowami|Co oznacza pojęcie/);
    const inFiles = 2;
    expect(texts).toHaveLength(
      LARGE.topics.length + LARGE.glossary.length + LARGE.flashcards.length + inFiles,
    );
  });

  it('stop at a hundred, and the next test starts with the rest', async () => {
    const request = await wanted([], { subject: subjectOf(130) });
    const first = await questionsFromDevice(request);
    if (!first.ok) throw new Error('expected questions');
    expect(first.value).toHaveLength(100);
    const answers = first.value.map((question) => sampleAnswer({ question }));
    const second = await aboutOf({ ...request, earlier: [sampleOpenTest(1, { answers })] });
    const all = request.subject.topics.map(({ title }) => title.pl);
    const left = all.filter((title) => first.value.every(({ about }) => about !== title));
    expect(left).toHaveLength(30);
    expect(second.slice(0, 30)).toEqual(left);
  });

  it('reach the text that a saved map had no room for', async () => {
    const lines = Array.from({ length: 200 }, (_, index) => `Zdanie ${index} mówi o popycie.`);
    const text = `# A\n\n${lines.join(' ')}\n\n## B\n\nTekst.\n\n# C\n\nTekst.`;
    const files = [
      { name: 'a.md', format: 'markdown', pages: [{ number: 1, text }], addedAt: 1 },
    ] as const;
    const topic = sampleTopic(3, { files, map: null });
    const whole = buildDeviceMap(topic, files, NOW);
    if (whole === null) throw new Error('expected a map');
    // How maps with a limit were saved.
    const cut = { pl: 'Zdanie 0 mówi o popycie.\n\n[…]', en: 'Zdanie 0 mówi o popycie.\n\n[…]' };
    const topics = whole.subject.topics.map(({ place: _, ...node }) => ({ ...node, body: cut }));
    const set = { ...whole, subject: { ...whole.subject, topics } };
    const map = { madeBy: 'device', sources: [{ name: 'a.md', addedAt: 1 }], set } as const;
    const server = await modelSaying(asking());
    const request = await wanted([{ ...topic, map }], { scopeId: courseScope(topic.id) });
    await questionsFromModel(request, access(), environment());
    const sent = server.requests.map(({ body }) => body).join();
    for (const line of lines) expect(sent).toContain(line);
  });

  it('cannot come from files without text', async () => {
    const empty = sampleTopic(2, {
      map: null,
      files: [{ name: 'a.md', format: 'markdown', pages: [{ number: 1, text: ' ' }], addedAt: 1 }],
    });
    const request = await wanted([empty], { scopeId: courseScope(topicId(2)) });
    const server = await modelSaying(asking());
    const nothing = { ok: false, failure: 'nothing-to-ask' };
    expect(await questionsFromDevice(request)).toEqual(nothing);
    const { readKey, ...others } = environment();
    expect(await questionsFromModel(request, access(), { readKey, ...others })).toEqual(nothing);
    expect(server.requests).toEqual([]);
    expect(readKey).not.toHaveBeenCalled();
  });
});

describe('questions from a model', () => {
  it('hold the material and the earlier questions', async () => {
    const server = await modelSaying(asking());
    const request = await wanted([notes], {
      scopeId: courseScope(notes.id),
      earlier: [sampleOpenTest()],
    });
    const outcome = await questionsFromModel(request, access(), environment());
    expect(outcome).toMatchObject({
      ok: true,
      value: [{ about: 'Termin' }, { about: 'Organ' }],
    });
    expect(askedOf(server)).toHaveLength(1);
    const body = server.requests[0]?.body ?? '';
    expect(body).toContain('Termin biegnie od dnia');
    expect(body).toContain('Czym jest');
    expect(body).toContain('Ruch jednostajny');
  });

  it('cover every passage of a large scope in several requests, one after another', async () => {
    const server = await modelSaying(asking());
    const progress: TestProgress[] = [];
    const onProgress = (next: TestProgress) => progress.push(next);
    const { readKey, isOnline } = environment();
    const request = await wanted([], { subject: subjectOf(20) });
    const outcome = await questionsFromModel(
      request,
      { ...access(), onProgress },
      { readKey, isOnline },
    );
    if (!outcome.ok) throw new Error(outcome.failure);
    expect(outcome.value.map(({ about }) => about)).toEqual(
      request.subject.topics.map(({ title }) => title.pl),
    );
    expect(askedOf(server).map((body) => passagesIn(body).length)).toEqual([8, 8, 4]);
    expect(progress.slice(0, 3)).toEqual([0, 1, 2].map((finished) => ({ finished, total: 3 })));
    expect(progress.at(-1)).toEqual({ finished: 4, total: 5 });
    // The keychain can ask the student each time.
    expect(readKey).toHaveBeenCalledTimes(1);
    // The questions of this test come before those of the finished ones.
    expect(server.requests[1]?.body).toContain('Kiedy „Punkt P7 działa,”, wersja A?');
  });

  it('are asked for again when they only name the topic, and never reach the test', async () => {
    const server = await modelSaying((request) => {
      if (server.requests.length > 1) return asking()(request);
      return says({
        questions: passagesIn(request.body).map((about, index) => ({
          passage: index + 1,
          question: `Wyjaśnij własnymi słowami temat „${about}”.`,
          reference: 'Punkt działa.',
          terms: [],
        })),
      });
    });
    const request = await wanted([], { subject: subjectOf(3) });
    const outcome = await questionsFromModel(request, access(), environment());
    if (!outcome.ok) throw new Error(outcome.failure);
    expect(outcome.value.map(({ text }) => text)).toEqual(
      [0, 1, 2].map((index) => questionOf(`Punkt P${index} działa,`, 1)),
    );
    expect(server.requests[0]?.body).not.toContain('was refused');
    expect(server.requests[1]?.body).toContain('was refused');
  });

  it('are about what says something first, and a list of links does not end the test', async () => {
    const links = subjectOf(20).topics.map((topic, index) => ({
      ...topic,
      id: `l${index}`,
      title: both(`Linki ${index}`),
      body: both(`Zobacz też:\nhttps://example.com/strona/${index}`),
    }));
    const { topics, ...rest } = subjectOf(9);
    const server = await modelSaying(asking((about) => about.startsWith('Temat')));
    const request = await wanted([], { subject: { ...rest, topics: [...links, ...topics] } });
    const outcome = await questionsFromModel(request, access(), environment());
    expect(abouts(outcome)).toEqual(topics.map(({ title }) => title.pl));
    expect(passagesIn(server.requests[0]?.body ?? '')[0]).toBe('Temat 0');
  });

  it('stop at a hundred', async () => {
    await modelSaying(asking());
    const request = await wanted([], { subject: subjectOf(101) });
    const outcome = await questionsFromModel(request, access(), environment());
    expect(outcome.ok && outcome.value).toHaveLength(100);
  });

  it('come from a second request for the passages that the first left out', async () => {
    const server = await modelSaying(
      asking((about, request) => request > 1 || about !== 'Temat 1'),
    );
    const outcome = await questionsFromModel(
      await wanted([], { subject: subjectOf(3) }),
      access(),
      environment(),
    );
    expect(abouts(outcome)).toEqual(['Temat 0', 'Temat 1', 'Temat 2']);
    expect(askedOf(server).map(passagesIn)).toEqual([
      ['Temat 0', 'Temat 1', 'Temat 2'],
      ['Temat 1'],
    ]);
  });

  it('leave out a passage that a model twice has no question about', async () => {
    const server = await modelSaying(asking((about) => about !== 'Temat 1'));
    const outcome = await questionsFromModel(
      await wanted([], { subject: subjectOf(3) }),
      access(),
      environment(),
    );
    expect(abouts(outcome)).toEqual(['Temat 0', 'Temat 2']);
    expect(askedOf(server)).toHaveLength(2);
  });

  it('do without a passage that is alone in its request, unless it is the only one', async () => {
    await modelSaying(asking((about) => about !== 'Temat 8'));
    const nine = await wanted([], { subject: subjectOf(9) });
    expect(abouts(await questionsFromModel(nine, access(), environment()))).toHaveLength(8);
    await modelSaying(asking(() => false));
    const one = { ...nine, subject: subjectOf(1) };
    expect(abouts(await questionsFromModel(one, access(), environment()))).toBe('unusable-reply');
  });

  it.each([
    ['first two requests hold', 0],
    ['last two requests hold', 8],
  ])('go on when the %s nothing to ask about', async (_, start) => {
    const silent = Array.from({ length: 16 }, (_none, index) => `Temat ${start + index}`);
    await modelSaying(asking((about) => !silent.includes(about)));
    const request = await wanted([], { subject: subjectOf(24) });
    expect(abouts(await questionsFromModel(request, access(), environment()))).toHaveLength(8);
  });

  it('leave out a number that the material spells in two ways', async () => {
    const spelled = subjectOf(3);
    const numbers = ['444', '4444', '112'];
    const topics = spelled.topics.map((topic, index) => ({
      ...topic,
      body: both(`Serwis P${index} odbiera pod numerem ${numbers[index]}, gdy pada deszcz.`),
    }));
    await modelSaying(({ body }) =>
      says({
        questions: sentIn(body).map(({ about }, index) => ({
          passage: index + 1,
          question: `Pod jakim numerem odbiera serwis P${about.at(-1)} podczas deszczu?`,
          reference: `Pod numerem ${numbers[Number(about.at(-1))]}.`,
          terms: [],
        })),
      }),
    );
    const request = await wanted([], { subject: { ...spelled, topics } });
    const outcome = await questionsFromModel(request, access(), environment());
    expect(abouts(outcome)).toEqual(['Temat 2']);
  });

  it('hold the same question once, also when it comes in two requests', async () => {
    const question = {
      question: 'Co działa, gdy pada deszcz?',
      reference: 'Dzwonek alarmowy.',
      terms: [],
    };
    const same = await modelSaying(({ body }) =>
      says({
        questions: sentIn(body).map(({ about, start }, index) => ({
          passage: index + 1,
          ...question,
          question:
            about === 'Temat 0' || about === 'Temat 8' ? question.question : `Kiedy „${start}”?`,
        })),
      }),
    );
    const outcome = await questionsFromModel(
      await wanted([], { subject: subjectOf(10) }),
      access(),
      environment(),
    );
    if (!outcome.ok) throw new Error(outcome.failure);
    const texts = outcome.value.map(({ text }) => text);
    expect(texts.filter((text) => text === question.question)).toHaveLength(1);
    expect(texts).toHaveLength(9);
    expect(askedOf(same)).toHaveLength(3);
  });

  it.each<[string, MockAnswer, string, number]>([
    ['finds nothing to ask about', says({ questions: [] }), 'unusable-reply', 6],
    ['cannot be read twice', says({ answer: 'no' }), 'unusable-reply', 2],
    ['refuses the key', { status: 401, body: '{}' }, 'rejected-key', 1],
    ['is down', { status: 503, body: '' }, 'provider-error', 1],
  ])(
    'fail when it %s, and none from the device take their place',
    async (_, answer, code, sent) => {
      const server = await modelSaying(answer);
      const request = await wanted([], { subject: subjectOf(20) });
      const outcome = await questionsFromModel(request, access(), environment());
      expect(outcome).toEqual({ ok: false, failure: code });
      expect(server.requests).toHaveLength(sent);
    },
  );

  it('are not asked for again after a failure in the middle', async () => {
    let isDown = true;
    const server = await modelSaying((request) => {
      const about = passagesIn(request.body);
      if (isDown && about.includes('Temat 16')) return { status: 503, body: '' };
      // Never a question about this one, so its second request must not repeat either.
      return asking((name) => name !== 'Temat 3')(request);
    });
    const request = await wanted([], { subject: subjectOf(20) });
    const { replies } = access();
    const failure = await questionsFromModel(request, { ...access(), replies }, environment());
    expect(failure).toEqual({ ok: false, failure: 'provider-error' });
    expect(server.requests).toHaveLength(4);

    isDown = false;
    const outcome = await questionsFromModel(request, { ...access(), replies }, environment());
    expect(abouts(outcome)).toHaveLength(19);
    expect(
      askedOf(server)
        .slice(4)
        .map((body) => passagesIn(body)[0]),
    ).toEqual(['Temat 16']);

    // Another model gets nothing that this one wrote.
    const other = { ...OPENAI, model: 'other-model' };
    await questionsFromModel(request, { ...access(other), replies }, environment());
    expect(askedOf(server)).toHaveLength(9);
  });

  it('stop between two requests on Cancel, and go on from there', async () => {
    const server = await modelSaying(asking());
    const request = await wanted([], { subject: subjectOf(20) });
    const { replies } = access();
    const controller = new AbortController();
    const onProgress = ({ finished }: TestProgress) => {
      if (finished === 1) controller.abort();
    };
    const stopped = { ...access(OPENAI, controller.signal), replies, onProgress };
    expect(await questionsFromModel(request, stopped, environment())).toEqual({
      ok: false,
      failure: 'cancelled',
    });
    expect(server.requests).toHaveLength(1);
    await questionsFromModel(request, { ...access(), replies }, environment());
    expect(askedOf(server)).toHaveLength(3);
  });

  it('start in the next test with what the first had no room for', async () => {
    const server = await modelSaying(asking());
    const request = await wanted([], { subject: subjectOf(104) });
    const first = await questionsFromModel(request, access(), environment());
    if (!first.ok) throw new Error(first.failure);
    const answers = first.value.map((question) => sampleAnswer({ question }));
    const before = server.requests.length;
    const earlier = [sampleOpenTest(1, { answers })];
    await questionsFromModel({ ...request, earlier }, access(), environment());
    expect(passagesIn(server.requests[before]?.body ?? '').slice(0, 4)).toEqual(
      [100, 101, 102, 103].map((index) => `Temat ${index}`),
    );
  });

  describe('in a scope with over a hundred passages that the device can ask about', () => {
    /** A statement in a form that no rule of the device knows. */
    const unknown = (index: number): Topic => ({
      ...(subjectOf(1).topics[0] as Topic),
      id: `u${index}`,
      title: both(`Osobno ${index}`),
      body: both(`Stary łańcuch numer Z${index} głośno skrzypi podczas jazdy.`),
    });
    const { topics, ...rest } = subjectOf(110);

    it('come from the other passages too, in the order of the material', async () => {
      await modelSaying(asking());
      const mixed = [unknown(0), ...topics.slice(0, 50), unknown(1), ...topics.slice(50)];
      const request = await wanted([], { subject: { ...rest, topics: mixed } });
      const outcome = await questionsFromModel(request, access(), environment());
      expect(abouts(outcome)).toEqual(mixed.slice(0, 100).map(({ title }) => title.pl));
    });

    it('reach the other passages in the next test when the first had no room for them', async () => {
      await modelSaying(asking());
      const mixed = [...topics, unknown(0), unknown(1)];
      const request = await wanted([], { subject: { ...rest, topics: mixed } });
      const first = await questionsFromModel(request, access(), environment());
      if (!first.ok) throw new Error(first.failure);
      expect(abouts(first)).not.toContain('Osobno 0');
      const answers = first.value.map((question) => sampleAnswer({ question }));
      const earlier = [sampleOpenTest(1, { answers })];
      const second = await questionsFromModel({ ...request, earlier }, access(), environment());
      expect(abouts(second).slice(0, 12)).toEqual(mixed.slice(100).map(({ title }) => title.pl));
    });
  });

  describe('that the model checks after writing them', () => {
    /** Refuses a question when `isFaulty` says so about its text. */
    const checking =
      (isFaulty: (question: string) => boolean, tag: 'questions' | 'written' = 'questions') =>
      (request: ReceivedRequest): MockAnswer => {
        if (sentIn(request.body).length > 0) {
          return asking()(request, request.body.includes('<faulty>') ? 2 : 1);
        }
        const { messages } = JSON.parse(request.body) as { messages: { content: string }[] };
        const [, asked = ''] = (messages.at(-1)?.content ?? '').split(`<${tag}>`);
        const checks = [...asked.matchAll(/^(\d+)\. (.+)$/gm)].map(([, number, text = '']) => ({
          number: Number(number),
          faulty: isFaulty(text),
          why: 'Powtórka.',
        }));
        return says({ checks });
      };

    it('are written once more when they are faulty, with the reason', async () => {
      const server = await modelSaying(checking((text) => text.includes('P1 działa,”, wersja A')));
      const request = await wanted([], { subject: subjectOf(5) });
      const outcome = await questionsFromModel(request, access(), environment());
      if (!outcome.ok) throw new Error(outcome.failure);
      expect(abouts(outcome)).toEqual(request.subject.topics.map(({ title }) => title.pl));
      expect(outcome.value[1]?.text).toBe(questionOf('Punkt P1 działa,', 2));
      const [, again = ''] = askedOf(server);
      expect(passagesIn(again)).toEqual(['Temat 1']);
      expect(again).toContain('Powtórka.');
    });

    it('are compared with their passages, and written once more when those say otherwise', async () => {
      const isFaulty = (text: string) => text.includes('P1 działa,”, wersja A');
      const server = await modelSaying(checking(isFaulty, 'written'));
      const request = await wanted([], { subject: subjectOf(5) });
      const outcome = await questionsFromModel(request, access(), environment());
      if (!outcome.ok) throw new Error(outcome.failure);
      expect(outcome.value[1]?.text).toBe(questionOf('Punkt P1 działa,', 2));
      const compared = server.requests
        .map(({ body }) => body)
        .find((body) => /<written>/.test(body));
      expect(compared).toMatch(/Passage: [^\n]*Punkt P1 działa, gdy pada deszcz\./);
      expect(askedOf(server).slice(1).map(passagesIn)).toEqual([['Temat 1']]);
    });

    it('are checked once more when the reply about them cannot be read', async () => {
      const check = checking((text) => text.includes('P1 działa,”, wersja A'), 'written');
      let unread = 1;
      const server = await modelSaying((request) => {
        if (!request.body.includes('<written>') || unread === 0) return check(request);
        unread -= 1;
        return says({ note: 'Nie wiem.' });
      });
      const request = await wanted([], { subject: subjectOf(5) });
      const outcome = await questionsFromModel(request, access(), environment());
      if (!outcome.ok) throw new Error(outcome.failure);
      expect(outcome.value[1]?.text).toBe(questionOf('Punkt P1 działa,', 2));
      const compared = server.requests.filter(({ body }) => body.includes('<written>'));
      expect(compared[1]?.body).toBe(compared[0]?.body);
    });

    it('are left out when they are faulty again, and the next test starts there', async () => {
      const server = await modelSaying(checking((text) => text.includes('P1 działa,')));
      const request = await wanted([], { subject: subjectOf(5) });
      const first = await questionsFromModel(request, access(), environment());
      if (!first.ok) throw new Error(first.failure);
      expect(abouts(first)).toEqual(['Temat 0', 'Temat 2', 'Temat 3', 'Temat 4']);
      expect(askedOf(server).slice(1).map(passagesIn)).toEqual([['Temat 1'], ['Temat 1']]);
      const answers = first.value.map((question) => sampleAnswer({ question }));
      const before = askedOf(server).length;
      const earlier = [sampleOpenTest(1, { answers })];
      await questionsFromModel({ ...request, earlier }, access(), environment());
      expect(passagesIn(askedOf(server)[before] ?? '')[0]).toBe('Temat 1');
    });

    it('are left out also when most of them are faulty', async () => {
      await modelSaying(checking((text) => !text.includes('P1 działa,')));
      const request = await wanted([], { subject: subjectOf(5) });
      const outcome = await questionsFromModel(request, access(), environment());
      expect(abouts(outcome)).toEqual(['Temat 1']);
    });

    it('all stay when the model refuses every one of them', async () => {
      const server = await modelSaying(checking(() => true));
      const request = await wanted([], { subject: subjectOf(5) });
      const outcome = await questionsFromModel(request, access(), environment());
      expect(abouts(outcome)).toHaveLength(5);
      expect(askedOf(server)).toHaveLength(1);
    });

    it('are not written again when only the check failed', async () => {
      let isDown = true;
      const server = await modelSaying((request) =>
        isDown && sentIn(request.body).length === 0 ? { status: 503, body: '' } : asking()(request),
      );
      const request = await wanted([], { subject: subjectOf(5) });
      const { replies } = access();
      const failure = await questionsFromModel(request, { ...access(), replies }, environment());
      expect(failure).toEqual({ ok: false, failure: 'provider-error' });
      isDown = false;
      const outcome = await questionsFromModel(request, { ...access(), replies }, environment());
      expect(abouts(outcome)).toHaveLength(5);
      expect(askedOf(server)).toHaveLength(1);
    });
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
