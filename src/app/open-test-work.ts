import { type AiEnvironment, askModel } from '../ai/ask-model';
import { chunkCharacters, readingOnce } from '../ai/distill';
import { buildDeviceMap, leavesTextOut } from '../domain/course/device-map';
import { type ListedTopic, topicStatus } from '../domain/course/topic';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { fold } from '../domain/knowledge/fold';
import { passageParts, questionBatches } from '../domain/open-test/batches';
import { deviceQuestions } from '../domain/open-test/device-questions';
import {
  type Grade,
  MAX_QUESTIONS,
  type OpenQuestion,
  type OpenTest,
} from '../domain/open-test/open-test';
import { leastAsked, type Passage, passagesOf } from '../domain/open-test/passages';
import {
  buildGradingPrompt,
  buildQuestionsPrompt,
  parseGradeReply,
  parseQuestionsReply,
} from '../domain/open-test/prompts';
import { isOnDevice, type ProviderSettings } from '../domain/tutor/provider';
import type { Locale } from '../i18n/translate';
import { readTopicFiles } from '../storage/course-topics';
import type { LocalDatabase } from '../storage/database';
import { scopeOf, scopeTitle, topicsWithFiles } from './open-test-scope';
import type { TestFailure, TestProgress } from './open-test-state';
import { keyIn } from './pasted-key';

export type Outcome<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly failure: TestFailure };

export interface QuestionsWanted {
  readonly database: LocalDatabase;
  readonly subject: StudySubject;
  readonly topics: readonly ListedTopic[];
  /** The finished ones about the subject, newest first. */
  readonly earlier: readonly OpenTest[];
  readonly scopeId: string | null;
  readonly locale: Locale;
  readonly now: number;
}

/** It is given no provider, no key and no way to send anything. */
export async function questionsFromDevice(
  wanted: QuestionsWanted,
): Promise<Outcome<readonly OpenQuestion[]>> {
  const passages = leastAsked(await passagesFor(wanted), wanted.earlier);
  const questions = deviceQuestions(passages, wanted.locale);
  return questions.length === 0 ? failed('nothing-to-ask') : { ok: true, value: questions };
}

export interface ModelAccess {
  readonly settings: ProviderSettings;
  readonly signal: AbortSignal;
}

/**
 * What a model wrote for each request, by the settings and the prompt. Another try after a failure
 * takes it from here instead of asking again. It quotes the material, so it stays in memory only.
 */
export type ModelReplies = Map<string, readonly (OpenQuestion | null)[]>;

export interface QuestionsAccess extends ModelAccess {
  /** Grows with every request that was of use. */
  readonly replies: ModelReplies;
  /** Called before each batch. */
  readonly onProgress: (progress: TestProgress) => void;
}

const TRIES = 2;

/**
 * Sends the material of the scope to the provider in `settings`, so only a click on its own button
 * may lead here. One request after another, and a second one for what the first left out. After a
 * failure the student decides what to do.
 */
export async function questionsFromModel(
  wanted: QuestionsWanted,
  { settings, signal, replies, onProgress }: QuestionsAccess,
  environment: AiEnvironment,
): Promise<Outcome<readonly OpenQuestion[]>> {
  const { subject, topics, earlier, scopeId, locale } = wanted;
  const maxCharacters = chunkCharacters(settings);
  const parts = leastAsked(passageParts(await passagesFor(wanted), maxCharacters), earlier).slice(
    0,
    MAX_QUESTIONS,
  );
  if (parts.length === 0) return failed('nothing-to-ask');
  const title = scopeTitle(scopeOf(scopeId, subject, topics), subject, locale);
  const inEarlierTests = earlier.flatMap(({ answers }) =>
    answers.map(({ question }) => question.text),
  );
  const asking = { ...environment, readKey: readingOnce(environment.readKey) };
  const made = new Map<Passage, OpenQuestion>();
  const hasQuestion = (part: Passage) => made.has(part);

  const batches = questionBatches(parts, maxCharacters);
  for (const [finished, batch] of batches.entries()) {
    onProgress({ finished, total: batches.length });
    for (let attempt = 0; attempt < TRIES && !batch.every(hasQuestion); attempt += 1) {
      const passages = batch.filter((part) => !hasQuestion(part));
      const inThisTest = [...made.values()].map(({ text }) => text).reverse();
      const prompt = buildQuestionsPrompt({
        title,
        passages,
        earlier: [...inThisTest, ...inEarlierTests],
        locale,
      });
      const request = JSON.stringify([settings, prompt]);
      let found = replies.get(request);
      if (found === undefined) {
        const reply = await askModel({ settings, prompt, signal }, asking);
        if (!reply.ok) return failed(reply.code);
        found = parseQuestionsReply(reply.text, passages);
      }
      const taken = new Set(inThisTest.map(fold));
      for (const [index, part] of passages.entries()) {
        const question = found[index];
        if (question && !taken.has(fold(question.text))) made.set(part, question);
      }
      // Also when a second try added nothing, or the requests after it would not be the same again.
      if (batch.some(hasQuestion)) replies.set(request, found);
    }
    // One passage alone may hold nothing to ask about.
    if (batch.length > 1 && !batch.some(hasQuestion)) return failed('unusable-reply');
  }
  if (made.size === 0) return failed('unusable-reply');
  return { ok: true, value: parts.flatMap((part) => made.get(part) ?? []) };
}

export interface AnswerToGrade {
  readonly question: OpenQuestion;
  /** Not blank. */
  readonly text: string;
  readonly locale: Locale;
}

/** Sends the answer to the provider in `settings`, once and only after a click on its own button. */
export async function gradeWithModel(
  { question, text, locale }: AnswerToGrade,
  { settings, signal }: ModelAccess,
  environment: AiEnvironment,
): Promise<Outcome<Grade>> {
  // Comes before the key, so that the keychain does not ask for access when nothing can be sent.
  if (!isOnDevice(settings) && !environment.isOnline()) return failed('offline');
  const blocked = await keyIn(settings, text, environment.readKey);
  if (blocked !== null) return failed(blocked);
  const prompt = buildGradingPrompt(question, text, locale);
  const reply = await askModel({ settings, prompt, signal }, environment);
  if (!reply.ok) return failed(reply.code);
  const grade = parseGradeReply(reply.text);
  return grade === null ? failed('unusable-reply') : { ok: true, value: grade };
}

/**
 * A finished test goes to SQLite, so an answer that nobody sends must not hold the key either. No
 * provider means no key to look for. A locked keychain does not stop the student.
 */
export async function hasPastedKey(
  settings: ProviderSettings | null,
  text: string,
  readKey: AiEnvironment['readKey'],
): Promise<boolean> {
  return settings !== null && (await keyIn(settings, text, readKey)) === 'pasted-key';
}

async function passagesFor(wanted: QuestionsWanted): Promise<readonly Passage[]> {
  return passagesOf(await sourcesOf(wanted), wanted.locale);
}

async function sourcesOf(wanted: QuestionsWanted): Promise<readonly StudySubject[]> {
  const { database, subject, topics, scopeId, now } = wanted;
  const scope = scopeOf(scopeId, subject, topics);
  if (scope.type === 'kb') return [onlyTopic(subject, scope.topicId)];
  const chosen = scope.type === 'course' ? [scope.topic] : topicsWithFiles(topics);
  const read = await Promise.all(chosen.map((topic) => materialOf(database, topic, now)));
  const found = read.filter((source) => source !== null);
  return scope.type === 'subject' ? [subject, ...found] : found;
}

/**
 * Its map, or one with the whole text of its files for this test alone. Null when the files hold no
 * text.
 */
async function materialOf(
  database: LocalDatabase,
  topic: ListedTopic,
  now: number,
): Promise<StudySubject | null> {
  const { map } = topic;
  const isWhole = topicStatus(topic) === 'ready' && map !== null && !leavesTextOut(map);
  const set = isWhole
    ? map.set
    : buildDeviceMap(
        topic,
        await readTopicFiles(database, topic.id),
        now,
        Number.POSITIVE_INFINITY,
      );
  return set && { ...set.subject, flashcards: set.flashcards };
}

function onlyTopic(subject: StudySubject, topicId: string): StudySubject {
  const topics = subject.topics.filter(({ id }) => id === topicId);
  const named = new Set(topics.flatMap(({ glossaryIds }) => glossaryIds));
  return {
    ...subject,
    topics,
    glossary: subject.glossary.filter(({ id }) => named.has(id)),
    flashcards: subject.flashcards.filter((card) => card.topicId === topicId),
  };
}

function failed(failure: TestFailure): { readonly ok: false; readonly failure: TestFailure } {
  return { ok: false, failure };
}
