import { type AiEnvironment, askModel } from '../ai/ask-model';
import { chunkCharacters, readingOnce } from '../ai/distill';
import { buildDeviceMap, leavesTextOut } from '../domain/course/device-map';
import { type ListedTopic, topicStatus } from '../domain/course/topic';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { fold } from '../domain/knowledge/fold';
import { passageParts, questionBatches } from '../domain/open-test/batches';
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
  isQuestionsReply,
  parseGradeReply,
  parseQuestionsReply,
} from '../domain/open-test/prompts';
import { isSameAnswer, type Stems, stemsOf } from '../domain/open-test/same-answer';
import { saysSomething } from '../domain/open-test/says-something';
import { redactApiKeys } from '../domain/redaction/redact-api-keys';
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

/** A summary of a lecture leads to the questions of the lecture once more. */
function withoutRepeats(questions: readonly OpenQuestion[]): readonly OpenQuestion[] {
  const kept: { question: OpenQuestion; stems: readonly [Stems, Stems] }[] = [];
  for (const question of questions) {
    const stems = [stemsOf(question.text), stemsOf(question.reference)] as const;
    const isRepeat = kept.some(
      ({ stems: [text, reference] }) =>
        isSameAnswer(stems[0], text) && isSameAnswer(stems[1], reference),
    );
    if (!isRepeat) kept.push({ question, stems });
  }
  return kept.map(({ question }) => question);
}

const textsOf = (tests: readonly OpenTest[]) =>
  tests.flatMap(({ answers }) => answers.map(({ question }) => question.text));

export interface ModelAccess {
  readonly settings: ProviderSettings;
  readonly signal: AbortSignal;
}

/**
 * What a model wrote for each request, by the settings and the prompt. Another try after a failure
 * takes it from here instead of asking again. It quotes the material, so it stays in memory only.
 */
export type ModelReplies = Map<string, string>;

export interface QuestionsAccess extends ModelAccess {
  readonly replies: ModelReplies;
  readonly onProgress: (progress: TestProgress) => void;
}

/** For passages without a question. A try that adds one is followed by another one. */
const TRIES = 2;

/**
 * Sends the material of the scope to the provider in `settings`, so only a click on its own button
 * may lead here. After a failure the student decides what to do.
 */
export async function questionsFromModel(
  wanted: QuestionsWanted,
  { settings, signal, replies, onProgress }: QuestionsAccess,
  environment: AiEnvironment,
): Promise<Outcome<readonly OpenQuestion[]>> {
  const { subject, topics, earlier, scopeId, locale } = wanted;
  const maxCharacters = chunkCharacters(settings);
  const inOrder = leastAsked(passageParts(await passagesFor(wanted), maxCharacters), earlier);
  // A list of links gets no question, so it is never asked about. It would come first in every test.
  const [saying, rest] = [true, false].map((says) =>
    inOrder.filter((part) => saysSomething(part) === says),
  );
  const queue = [...(saying ?? []), ...(rest ?? [])];
  if (queue.length === 0) return failed('nothing-to-ask');
  const title = scopeTitle(scopeOf(scopeId, subject, topics), subject, locale);
  const inEarlierTests = textsOf(earlier);
  const asking = { ...environment, readKey: readingOnce(environment.readKey) };
  const made = new Map<Passage, OpenQuestion>();
  const hasQuestion = (part: Passage) => made.has(part);
  let finished = 0;
  let total = 0;

  const write = async (asked: readonly Passage[]): Promise<TestFailure | null> => {
    const batches = questionBatches(asked, maxCharacters);
    total += batches.length;
    for (const batch of batches) {
      onProgress({ finished, total });
      let isReadable = false;
      let isAdding = true;
      for (
        let attempt = 0;
        (attempt < TRIES || isAdding) && !batch.every(hasQuestion);
        attempt += 1
      ) {
        const before = made.size;
        const passages = batch.filter((part) => !hasQuestion(part));
        const inThisTest = [...made.values()].map(({ text }) => text).reverse();
        const prompt = buildQuestionsPrompt({
          title,
          passages,
          earlier: [...inThisTest, ...inEarlierTests],
          locale,
          isSecondTry: attempt > 0,
        });
        const request = JSON.stringify([settings, prompt]);
        let text = replies.get(request);
        if (text === undefined) {
          const reply = await askModel({ settings, prompt, signal }, asking);
          if (!reply.ok) return reply.code;
          text = redactApiKeys(reply.text);
        }
        isReadable ||= isQuestionsReply(text);
        const found = parseQuestionsReply(text, passages, locale);
        const taken = new Set(inThisTest.map(fold));
        for (const [index, part] of passages.entries()) {
          const question = found[index];
          if (question && !taken.has(fold(question.text))) made.set(part, question);
        }
        isAdding = made.size > before;
        // Also when a second try added nothing, or the requests after it would not be the same again.
        if (batch.some(hasQuestion)) replies.set(request, text);
      }
      // What earlier tests left out comes first and may hold nothing to ask about, so only a reply
      // that cannot be read ends the test.
      if (!isReadable && !batch.some(hasQuestion)) return 'unusable-reply';
      finished += 1;
    }
    return null;
  };

  const parts: Passage[] = [];
  // What gets no question comes first in every test, so a test that is mostly empty goes on past it.
  while (queue.length > 0 && made.size < MAX_QUESTIONS / 2) {
    const next = queue.splice(0, MAX_QUESTIONS - made.size);
    parts.push(...next);
    const failure = await write(next);
    if (failure !== null) return failed(failure);
    // A passage without a question counts as never asked, so the next test starts with it.
    dropRepeats(made, parts);
  }
  if (made.size === 0) return failed('unusable-reply');
  return { ok: true, value: parts.flatMap((part) => made.get(part) ?? []) };
}

function dropRepeats(made: Map<Passage, OpenQuestion>, parts: readonly Passage[]): void {
  const kept = new Set(withoutRepeats(parts.flatMap((part) => made.get(part) ?? [])));
  for (const [part, question] of made) if (!kept.has(question)) made.delete(part);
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
 * Its map, or a new one for this test alone when the saved one is old or leaves text out. Null when
 * the files hold no text.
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
