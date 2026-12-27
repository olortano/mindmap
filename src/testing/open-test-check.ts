/**
 * What `scripts/check-open-tests.ts` runs on real files: the app's own way to an open-ended test, then
 * a check that the model wrote each question about a part of the material. It does not judge them.
 */
import { courseScope } from '../app/open-test-scope';
import { type ModelReplies, questionsFromModel } from '../app/open-test-work';
import { buildDeviceMap } from '../domain/course/device-map';
import { type ListedTopic, topicName } from '../domain/course/topic';
import { isRecord } from '../domain/decoding/decoder';
import { readObject } from '../domain/decoding/json';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { fold } from '../domain/knowledge/fold';
import type { OpenQuestion, OpenTest } from '../domain/open-test/open-test';
import type { TutorPrompt } from '../domain/tutor/prompt';
import type { ProviderSettings } from '../domain/tutor/provider';
import { ApiKeySecret } from '../secrets/api-key-secret';
import { readTopicFiles, readTopics } from '../storage/course-topics';
import type { LocalDatabase } from '../storage/database';
import { readSubjects } from '../storage/subjects';

interface TestJob {
  readonly database: LocalDatabase;
  readonly subjectId: string;
  /** A part of the name of a topic. Null for the whole subject. */
  readonly topic: string | null;
  readonly model: string;
  /** Of a server that speaks like OpenAI. */
  readonly url: string;
  /** Asks as OpenAI in the cloud is asked. The caller sends its requests to `url`. */
  readonly asCloud: boolean;
  /** How many tests to make, each after the one before is finished. */
  readonly tests: number;
}

interface CheckedQuestion {
  readonly about: string;
  readonly question: string;
  /** The specific thing that it asks about, in the words of the model. */
  readonly asksAbout: string;
  readonly problems: readonly string[];
  /** The number of the reply that holds this very question. Null when none does. */
  readonly reply: number | null;
}

/** What the model answered to one request of the test, before the app reads it. */
interface UsedReply {
  /** From 1, in the order of the requests. */
  readonly number: number;
  readonly prompt: TutorPrompt;
  readonly reply: string;
}

interface CheckedTest {
  readonly questions: readonly CheckedQuestion[];
  readonly replies: readonly UsedReply[];
}

export async function subjectIds(database: LocalDatabase): Promise<readonly string[]> {
  return (await readSubjects(database)).map(({ id }) => id);
}

/** Gives each test when it is ready, because a model needs many minutes for one. */
export async function* checkTests(job: TestJob): AsyncGenerator<CheckedTest | string> {
  const { database, subjectId, model, url } = job;
  const settings: ProviderSettings = job.asCloud
    ? { provider: 'openai', model, baseUrl: null }
    : { provider: 'custom', model, baseUrl: url };
  const subject = (await readSubjects(database)).find(({ id }) => id === subjectId);
  if (subject === undefined) throw new Error(`No subject ${subjectId}`);
  const topics = (await readTopics(database)).filter((topic) => topic.subjectId === subjectId);
  const chosen =
    job.topic === null
      ? null
      : topics.find(
          (topic) => topic.files.length > 0 && topicName(topic).includes(job.topic ?? ''),
        );
  if (chosen === undefined) throw new Error(`No topic with files is named ${job.topic}`);
  const material = await materialOf(database, chosen === null ? topics : [chosen]);
  const earlier: OpenTest[] = [];
  for (let round = 1; round <= job.tests; round += 1) {
    const wanted = {
      database,
      subject: { ...subject, flashcards: [] } satisfies StudySubject,
      topics,
      earlier,
      scopeId: chosen === null ? null : courseScope(chosen.id),
      locale: 'pl',
      now: 0,
    } as const;
    // The app starts every test without the replies of the last one too.
    const kept: ModelReplies = new Map();
    const ask = () =>
      questionsFromModel(
        wanted,
        {
          settings,
          signal: new AbortController().signal,
          replies: kept,
          onProgress: ({ finished, total }) => console.log(`      ${finished}/${total}`),
        },
        {
          readKey: async () => (job.asCloud ? new ApiKeySecret('no-key-is-needed') : null),
          isOnline: () => true,
        },
      );
    let outcome = await ask();
    // A student presses the button once more, and the replies so far are not asked for again.
    for (let tries = 1; tries < TRIES && !outcome.ok; tries += 1) {
      console.log(`      ${outcome.failure}, once more`);
      outcome = await ask();
    }
    if (!outcome.ok) {
      yield outcome.failure;
      return;
    }
    const replies = usedReplies(kept);
    yield { questions: checked(outcome.value, material, replies), replies };
    earlier.unshift(finishedTest(subjectId, round, outcome.value));
  }
}

const TRIES = 3;

/** Each request is kept as its settings and its prompt. */
function usedReplies(kept: ModelReplies): readonly UsedReply[] {
  return [...kept].map(([request, reply], index) => {
    const [, prompt] = JSON.parse(request) as [ProviderSettings, TutorPrompt];
    return { number: index + 1, prompt, reply };
  });
}

const withoutBreaks = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Every question that a reply holds, with the spaces that the app puts between its words. */
function questionsIn(reply: string): readonly string[] {
  const data = readObject(reply);
  const items: readonly unknown[] =
    isRecord(data) && Array.isArray(data.questions) ? data.questions : [];
  return items.flatMap((item) =>
    isRecord(item) && typeof item.question === 'string' ? [withoutBreaks(item.question)] : [],
  );
}

interface Piece {
  readonly about: string;
  readonly text: string;
}

/** Both the saved map and a new one, because the app takes either. */
async function materialOf(
  database: LocalDatabase,
  topics: readonly ListedTopic[],
): Promise<readonly Piece[]> {
  const pieces = await Promise.all(
    topics.map(async (topic) => {
      const made = buildDeviceMap(topic, await readTopicFiles(database, topic.id), 0);
      return [topic.map?.set, made].flatMap((set) =>
        (set?.subject.topics ?? []).map(({ title, body }) => ({ about: title.pl, text: body.pl })),
      );
    }),
  );
  return pieces.flat();
}

const squeezed = (text: string) => fold(text).replace(/[^\p{L}\p{N}]+/gu, '');

function checked(
  questions: readonly OpenQuestion[],
  material: readonly Piece[],
  replies: readonly UsedReply[],
): readonly CheckedQuestion[] {
  const asked = new Set<string>();
  const written = replies.map(({ number, reply }) => ({ number, texts: questionsIn(reply) }));
  return questions.map(({ about, text, reference }) => {
    const reply = written.find(({ texts }) => texts.includes(withoutBreaks(text)))?.number ?? null;
    const problems = [
      ...(material.some((piece) => piece.about === about) ? [] : ['no such passage']),
      ...(reply === null ? ['in no reply of the model'] : []),
      ...(asked.has(squeezed(text)) ? ['asked twice'] : []),
    ];
    asked.add(squeezed(text));
    return { about, question: text, asksAbout: reference, problems, reply };
  });
}

function finishedTest(
  subjectId: string,
  round: number,
  questions: readonly OpenQuestion[],
): OpenTest {
  return {
    id: `00000000-0000-4000-8000-${String(round).padStart(12, '0')}`,
    subjectId,
    locale: 'pl',
    madeBy: 'model',
    startedAt: round,
    finishedAt: round,
    answers: questions.map((question) => ({
      question,
      text: '',
      grade: { by: 'self', verdict: 'correct' },
    })),
  };
}
