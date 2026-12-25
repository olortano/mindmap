import { type AiEnvironment, askModel } from '../ai/ask-model';
import { chunkCharacters, readingOnce } from '../ai/distill';
import { buildDeviceMap, leavesTextOut } from '../domain/course/device-map';
import { type ListedTopic, topicStatus } from '../domain/course/topic';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { fold } from '../domain/knowledge/fold';
import { passageParts, questionBatches } from '../domain/open-test/batches';
import { doubtfulNumbers } from '../domain/open-test/concrete';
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
  buildReviewPrompt,
  buildSourcePrompt,
  type Fault,
  isQuestionsReply,
  isReviewReply,
  parseGradeReply,
  parseQuestionsReply,
  parseReviewReply,
  reviewBatches,
  type Sourced,
  sourceBatches,
} from '../domain/open-test/prompts';
import { isSameAnswer, type Stems, stemsOf } from '../domain/open-test/same-answer';
import { isAboutItself, saysSomething } from '../domain/open-test/says-something';
import { redactApiKeys } from '../domain/redaction/redact-api-keys';
import type { TutorPrompt } from '../domain/tutor/prompt';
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

const TRIES = 2;
/** How many times a question that the check refused is written again. */
const REWRITES = 2;
/** From this many questions on, a check that refuses every one says more about the model. */
const MANY = 3;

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
  const queue = [...(saying ?? []), ...(rest ?? [])].filter((part) => !isAboutItself(part));
  if (queue.length === 0) return failed('nothing-to-ask');
  const material = [...inOrder, ...(await outsideOf(inOrder, wanted, maxCharacters))];
  const title = scopeTitle(scopeOf(scopeId, subject, topics), subject, locale);
  const inEarlierTests = textsOf(earlier);
  const asking = { ...environment, readKey: readingOnce(environment.readKey) };
  /** `keep` stores a reply that was of use. Another try takes it from there. */
  const replyTo = async (prompt: TutorPrompt) => {
    const request = JSON.stringify([settings, prompt]);
    const stored = replies.get(request);
    if (stored !== undefined) return { ok: true, text: stored, keep: () => undefined } as const;
    const reply = await askModel({ settings, prompt, signal }, asking);
    if (!reply.ok) return reply;
    const text = redactApiKeys(reply.text);
    return { ok: true, text, keep: () => void replies.set(request, text) } as const;
  };

  const isDoubtful = doubtfulNumbers(material);
  const made = new Map<Passage, OpenQuestion>();
  const hasQuestion = (part: Passage) => made.has(part);
  let finished = 0;
  let total = 0;

  const write = async (
    asked: readonly Passage[],
    faults?: ReadonlyMap<Passage, Fault>,
  ): Promise<TestFailure | null> => {
    const batches = questionBatches(asked, maxCharacters);
    total += batches.length;
    for (const batch of batches) {
      onProgress({ finished, total });
      const tries = faults === undefined ? TRIES : 1;
      let isReadable = false;
      for (let attempt = 0; attempt < tries && !batch.every(hasQuestion); attempt += 1) {
        const passages = batch.filter((part) => !hasQuestion(part));
        const inThisTest = [...made.values()].map(({ text }) => text).reverse();
        const prompt = buildQuestionsPrompt({
          title,
          passages,
          earlier: [...inThisTest, ...inEarlierTests],
          locale,
          isSecondTry: attempt > 0,
          ...(faults === undefined ? {} : { faults }),
        });
        const reply = await replyTo(prompt);
        if (!reply.ok) return reply.code;
        isReadable ||= isQuestionsReply(reply.text);
        const found = parseQuestionsReply(reply.text, passages, locale);
        const taken = new Set(inThisTest.map(fold));
        for (const [index, part] of passages.entries()) {
          const question = found[index];
          if (question === null || question === undefined || taken.has(fold(question.text)))
            continue;
          if (!isDoubtful(question.reference)) made.set(part, question);
        }
        // Also when a second try added nothing, or the requests after it would not be the same again.
        if (faults !== undefined || batch.some(hasQuestion)) reply.keep();
      }
      // What earlier tests left out comes first and may hold nothing to ask about, so only a reply
      // that cannot be read ends the test.
      if (faults === undefined && !isReadable && !batch.some(hasQuestion)) return 'unusable-reply';
      finished += 1;
    }
    return null;
  };

  const verdictOn = async (prompt: TutorPrompt) => {
    let reply = await replyTo(prompt);
    for (let tries = 1; tries < TRIES && reply.ok && !isReviewReply(reply.text); tries += 1) {
      reply = await replyTo(prompt);
    }
    if (reply.ok && isReviewReply(reply.text)) reply.keep();
    return reply;
  };

  /** Without the material, as the student sees them. */
  const review = async (asked: readonly Passage[]): Promise<TestFailure | Map<Passage, Fault>> => {
    const partOf = new Map(asked.flatMap((part) => pairOf(made.get(part), part)));
    const before = [...made.values()].filter((question) => !partOf.has(question));
    const faults = new Map<Passage, Fault>();
    const batches = reviewBatches([...partOf.keys()], maxCharacters);
    total += batches.length;
    for (const questions of batches) {
      onProgress({ finished, total });
      const reply = await verdictOn(buildReviewPrompt({ questions, before, locale }));
      if (!reply.ok) return reply.code;
      const found = parseReviewReply(reply.text, questions);
      for (const [index, question] of questions.entries()) {
        const part = partOf.get(question);
        const why = found[index] ?? null;
        if (why === null) before.push(question);
        else if (part !== undefined) faults.set(part, { question: question.text, why });
      }
      finished += 1;
    }
    return faults;
  };

  /** Reviews the questions about `asked`, and compares those that pass with the material. */
  const check = async (
    asked: readonly Passage[],
  ): Promise<TestFailure | ReadonlyMap<Passage, Fault>> => {
    const faults = await review(asked);
    if (typeof faults === 'string') return faults;
    const written = asked.flatMap((passage): readonly Sourced[] => {
      const question = made.get(passage);
      return question === undefined || faults.has(passage) ? [] : [{ question, passage }];
    });
    const comparisons = sourceBatches(written, maxCharacters);
    total += comparisons.length;
    for (const batch of comparisons) {
      onProgress({ finished, total });
      const reply = await verdictOn(buildSourcePrompt(batch, material, maxCharacters, locale));
      if (!reply.ok) return reply.code;
      const found = parseReviewReply(reply.text, batch);
      for (const [index, { question, passage }] of batch.entries()) {
        const why = found[index] ?? null;
        if (why !== null) faults.set(passage, { question: question.text, why });
      }
      finished += 1;
    }
    return faults;
  };

  /** Writes about `asked` and keeps the questions that pass. False when the model cannot tell. */
  const add = async (asked: readonly Passage[]): Promise<TestFailure | boolean> => {
    const failure = await write(asked);
    if (failure !== null) return failure;
    dropRepeats(made, parts);
    const written = asked.filter(hasQuestion).length;
    if (written === 0) return true;
    let faults = await check(asked);
    // A model that refuses all of many questions cannot tell, so its questions stay.
    if (typeof faults !== 'string' && faults.size === written && written >= MANY) return false;
    for (let round = 0; ; round += 1) {
      if (typeof faults === 'string') return faults;
      // What is left out counts as never asked, so the next test starts with its passage.
      for (const part of faults.keys()) made.delete(part);
      if (faults.size === 0 || round === REWRITES) return true;
      const refused = [...faults.keys()];
      const failedAgain = await write(refused, faults);
      if (failedAgain !== null) return failedAgain;
      dropRepeats(made, parts);
      faults = await check(refused);
    }
  };

  const parts: Passage[] = [];
  let canTell = true;
  // What gets no question comes first in every test, so a test that is mostly empty goes on past it.
  while (queue.length > 0 && made.size < MAX_QUESTIONS / 2) {
    const next = queue.splice(0, MAX_QUESTIONS - made.size);
    parts.push(...next);
    const outcome = await add(next);
    if (typeof outcome === 'string') return failed(outcome);
    canTell &&= outcome;
  }
  if (made.size === 0) return failed('unusable-reply');
  if (canTell) {
    // Next to other questions the model sees faults that it passed over before.
    const lastFaults = await review(parts.toReversed());
    if (typeof lastFaults === 'string') return failed(lastFaults);
    if (lastFaults.size < made.size) for (const part of lastFaults.keys()) made.delete(part);
  }
  return { ok: true, value: parts.flatMap((part) => made.get(part) ?? []) };
}

const pairOf = <Key, Value>(key: Key | undefined, value: Value): readonly [Key, Value][] =>
  key === undefined ? [] : [[key, value]];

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

/**
 * The rest of the subject. The student learns all of it, so a second right answer from another topic
 * counts too.
 */
async function outsideOf(
  parts: readonly Passage[],
  wanted: QuestionsWanted,
  maxCharacters: number,
): Promise<readonly Passage[]> {
  if (wanted.scopeId === null) return [];
  const keyOf = ({ about, text }: Passage) => JSON.stringify([about, text]);
  const inScope = new Set(parts.map(keyOf));
  const all = passageParts(await passagesFor({ ...wanted, scopeId: null }), maxCharacters);
  return all.filter((part) => !inScope.has(keyOf(part)));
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
