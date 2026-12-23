import { type AiEnvironment, askModel } from '../ai/ask-model';
import { chunkCharacters } from '../ai/distill';
import { buildDeviceMap } from '../domain/course/device-map';
import { type ListedTopic, topicStatus } from '../domain/course/topic';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { deviceQuestions } from '../domain/open-test/device-questions';
import type { Grade, OpenQuestion, OpenTest } from '../domain/open-test/open-test';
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
import type { TestFailure } from './open-test-state';
import { keyIn } from './pasted-key';

export type Outcome<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly failure: TestFailure };

export interface QuestionsWanted {
  readonly database: LocalDatabase;
  readonly subject: StudySubject;
  /** Those of the subject. */
  readonly topics: readonly ListedTopic[];
  /** The finished ones about the subject, newest first. */
  readonly earlier: readonly OpenTest[];
  readonly scopeId: string | null;
  readonly count: number;
  readonly locale: Locale;
  readonly now: number;
}

/** It is given no provider, no key and no way to send anything. */
export async function questionsFromDevice(
  wanted: QuestionsWanted,
): Promise<Outcome<readonly OpenQuestion[]>> {
  const questions = deviceQuestions(await passagesFor(wanted), wanted.count, wanted.locale);
  return questions.length === 0 ? failed('nothing-to-ask') : { ok: true, value: questions };
}

export interface ModelAccess {
  readonly settings: ProviderSettings;
  readonly signal: AbortSignal;
}

/**
 * Sends pieces of the material to the provider in `settings`, so only a click on its own button may
 * lead here. One request. After a failure the student decides what to do.
 */
export async function questionsFromModel(
  wanted: QuestionsWanted,
  { settings, signal }: ModelAccess,
  environment: AiEnvironment,
): Promise<Outcome<readonly OpenQuestion[]>> {
  const { subject, topics, earlier, scopeId, count, locale } = wanted;
  const passages = await passagesFor(wanted);
  if (passages.length === 0) return failed('nothing-to-ask');
  const prompt = buildQuestionsPrompt({
    title: scopeTitle(scopeOf(scopeId, subject, topics), subject, locale),
    passages,
    earlier: earlier.flatMap(({ answers }) => answers.map(({ question }) => question.text)),
    count,
    locale,
    maxCharacters: chunkCharacters(settings),
  });
  const reply = await askModel({ settings, prompt, signal }, environment);
  if (!reply.ok) return failed(reply.code);
  const questions = parseQuestionsReply(reply.text, prompt, count);
  return questions === null ? failed('unusable-reply') : { ok: true, value: questions };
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

/** The ones that were asked about least come first. */
async function passagesFor(wanted: QuestionsWanted): Promise<readonly Passage[]> {
  const sources = await sourcesOf(wanted);
  return leastAsked(passagesOf(sources, wanted.locale), wanted.earlier);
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

/** Its map, or one made of its files for this test alone. Null when the files hold no text. */
async function materialOf(
  database: LocalDatabase,
  topic: ListedTopic,
  now: number,
): Promise<StudySubject | null> {
  const isReady = topicStatus(topic) === 'ready';
  const set =
    isReady && topic.map !== null
      ? topic.map.set
      : buildDeviceMap(topic, await readTopicFiles(database, topic.id), now);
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
