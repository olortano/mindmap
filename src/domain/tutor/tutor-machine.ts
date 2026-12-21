import { termCardId } from '../cards/cards';
import type { Subject, Topic } from '../knowledge/subject';
import { redactApiKeys } from '../redaction/redact-api-keys';
import { type AskedQuestion, isSameContent, questionsOf } from './questions';
import { quizExercise, quizQuestions } from './quiz';
import { parseReply } from './reply';
import type { Quiz, TutorChange, TutorMessage, TutorRequest, TutorThread } from './thread';
import { bestTopic, pinnedTopic, resolveTopic } from './topics';
import type { Locale } from './words';

export type TutorEvent =
  /** The text matters only for a typed question. */
  | { readonly type: 'ask'; readonly request: TutorRequest; readonly text: string }
  /** What the model wrote, unchanged. */
  | { readonly type: 'reply'; readonly text: string }
  | { readonly type: 'choose-topic'; readonly topicId: string }
  /** The position is the one from `show-quiz`, so a double click cannot answer the next question. */
  | { readonly type: 'answer-quiz'; readonly position: number; readonly chosenId: string };

export interface TutorContext {
  readonly subject: Subject;
  readonly locale: Locale;
  readonly now: number;
  readonly random: () => number;
}

export type NextStep =
  /** Send `buildPrompt` of the new thread and pass the answer back as a `reply`. */
  | { readonly type: 'ask-model' }
  | { readonly type: 'show-topics'; readonly topicIds: readonly string[] }
  /** The question at this position of `activeQuiz`. */
  | { readonly type: 'show-quiz'; readonly position: number }
  | { readonly type: 'wait' };

/** A term that the student got wrong. Goes to `recordReview` with its rating. */
export interface CardCandidate {
  readonly subjectId: string;
  readonly cardId: string;
  readonly rating: 'again';
}

export interface TutorStep {
  readonly thread: TutorThread;
  /** To be saved in this order. Applied to the old thread they give the new one. */
  readonly changes: readonly TutorChange[];
  readonly next: NextStep;
  readonly candidate: CardCandidate | null;
}

export function startThread(id: string, subjectId: string, now: number): TutorThread {
  return { id, subjectId, startedAt: now, topic: null, messages: [], quizzes: [] };
}

export function advanceTutor(
  thread: TutorThread,
  event: TutorEvent,
  context: TutorContext,
): TutorStep {
  switch (event.type) {
    case 'ask':
      return event.request === 'question'
        ? askQuestion(thread, redactApiKeys(event.text).trim(), context)
        : pressButton(thread, event.request, context);
    case 'reply':
      return receiveReply(thread, event.text, context);
    case 'choose-topic':
      return context.subject.topics.some(({ id }) => id === event.topicId)
        ? pinTopic(unchanged(thread), event.topicId, context.now)
        : unchanged(thread);
    case 'answer-quiz':
      return answerQuiz(thread, event.position, event.chosenId);
  }
}

export function applyTutorChange(thread: TutorThread, change: TutorChange): TutorThread {
  switch (change.type) {
    case 'start-thread':
      return change.thread;
    case 'add-message':
      return { ...thread, messages: [...thread.messages, change.message] };
    case 'pin-topic':
      return { ...thread, topic: change.topic };
    case 'start-quiz':
      return { ...thread, quizzes: [...thread.quizzes, change.quiz] };
    case 'answer-quiz': {
      const { askedAt, position, chosenId } = change;
      return {
        ...thread,
        quizzes: thread.quizzes.map((quiz) =>
          quiz.askedAt === askedAt ? withAnswer(quiz, position, chosenId) : quiz,
        ),
      };
    }
  }
}

/** The quiz in front of the student. Any message after it means that the student left it. */
export function activeQuiz(thread: TutorThread): Quiz | null {
  const quiz = thread.quizzes.at(-1);
  if (quiz === undefined || positionIn(quiz) === -1) return null;
  return (thread.messages.at(-1)?.sentAt ?? 0) > quiz.askedAt ? null : quiz;
}

function askQuestion(thread: TutorThread, text: string, context: TutorContext): TutorStep {
  if (text === '') return unchanged(thread);
  const { subject, locale, now, random } = context;
  const isSaved = isPending(thread, 'question', text);
  const asked = isSaved
    ? unchanged(thread)
    : addMessage(thread, {
        role: 'student',
        request: 'question',
        text,
        sentAt: timeAfter(thread, now),
      });
  const { messages } = asked.thread;
  const question = questionsOf(messages, locale).at(-1);
  if (question === undefined || question.sentAt !== messages.at(-1)?.sentAt) return askModel(asked);

  const earlier = questionsOf(messages.slice(0, -1), locale);
  const isRepeated = ({ content }: AskedQuestion) =>
    isSameContent(content, question.content, locale);
  if (canShowQuiz(thread, context) && earlier.slice(-1).some(isRepeated)) return unchanged(thread);
  const quizzedAt = thread.quizzes.at(-1)?.askedAt ?? 0;
  const answered = earlier.filter(({ isAnswered, sentAt }) => isAnswered && sentAt > quizzedAt);
  const repeated = answered.findLast(isRepeated);
  if (repeated === undefined) return askModel(asked);

  const topic = topicOf(repeated, thread, context);
  const questions = quizQuestions(subject, question.text, topic, locale, random);
  if (questions.length === 0) return askModel(asked);
  const quiz = { askedAt: timeAfter(asked.thread, now), questions };
  return record(asked, { type: 'start-quiz', threadId: thread.id, quiz });
}

/** The pinned topic, unless a later question has moved the pin. */
function topicOf(
  { text, sentAt }: AskedQuestion,
  thread: TutorThread,
  { subject, locale }: TutorContext,
): Topic | null {
  const next = thread.messages.find(
    (message) => message.request === 'question' && message.sentAt > sentAt,
  );
  const isMoved = next !== undefined && (thread.topic?.pinnedAt ?? 0) > next.sentAt;
  const pinned = pinnedTopic(subject, thread);
  const best = bestTopic(subject, text, locale);
  return isMoved ? (best ?? pinned) : (pinned ?? best);
}

function pressButton(
  thread: TutorThread,
  request: Exclude<TutorRequest, 'question'>,
  { now }: TutorContext,
): TutorStep {
  if (!thread.messages.some(({ role }) => role === 'tutor')) return unchanged(thread);
  if (isPending(thread, request, '')) return askModel(unchanged(thread));
  const sentAt = timeAfter(thread, now);
  return askModel(addMessage(thread, { role: 'student', request, text: '', sentAt }));
}

function receiveReply(
  thread: TutorThread,
  reply: string,
  { subject, locale, now }: TutorContext,
): TutorStep {
  const { claimedTopicId, text } = parseReply(redactApiKeys(reply));
  if (pendingMessage(thread) === null || text === '') return unchanged(thread);
  const sentAt = timeAfter(thread, now);
  const answered = addMessage(thread, { role: 'tutor', request: null, text, sentAt });
  const question = questionsOf(thread.messages, locale).at(-1)?.text ?? '';
  const resolution = resolveTopic(subject, claimedTopicId, question, locale);
  if (resolution.type === 'topic') return pinTopic(answered, resolution.topicId, now);
  if (resolution.topicIds.length === 0) return answered;
  return { ...answered, next: { type: 'show-topics', topicIds: resolution.topicIds } };
}

function answerQuiz(thread: TutorThread, position: number, chosenId: string): TutorStep {
  const quiz = activeQuiz(thread);
  if (quiz === null || position !== positionIn(quiz)) return unchanged(thread);
  const question = quiz.questions[position];
  if (!question?.optionIds.includes(chosenId)) return unchanged(thread);
  const { askedAt } = quiz;
  const step = record(unchanged(thread), {
    type: 'answer-quiz',
    threadId: thread.id,
    askedAt,
    position,
    chosenId,
  });
  if (chosenId === question.termId) return step;
  const cardId = termCardId(question.termId);
  return { ...step, candidate: { subjectId: thread.subjectId, cardId, rating: 'again' } };
}

function pinTopic(step: TutorStep, topicId: string, now: number): TutorStep {
  const { thread } = step;
  if (thread.topic?.topicId === topicId) return step;
  const topic = { topicId, pinnedAt: timeAfter(thread, now) };
  return record(step, { type: 'pin-topic', threadId: thread.id, topic });
}

function addMessage(thread: TutorThread, message: TutorMessage): TutorStep {
  return record(unchanged(thread), { type: 'add-message', threadId: thread.id, message });
}

function record(step: TutorStep, change: TutorChange): TutorStep {
  const thread = applyTutorChange(step.thread, change);
  return { ...unchanged(thread), changes: [...step.changes, change] };
}

function unchanged(thread: TutorThread): TutorStep {
  const quiz = activeQuiz(thread);
  return {
    thread,
    changes: [],
    next: quiz === null ? { type: 'wait' } : { type: 'show-quiz', position: positionIn(quiz) },
    candidate: null,
  };
}

function askModel(step: TutorStep): TutorStep {
  return { ...step, next: { type: 'ask-model' } };
}

/** The student's message that still waits for the model. A quiz is an answer too. */
function pendingMessage(thread: TutorThread): TutorMessage | null {
  const last = thread.messages.at(-1);
  if (last?.role !== 'student') return null;
  return last.sentAt > (thread.quizzes.at(-1)?.askedAt ?? 0) ? last : null;
}

function isPending(thread: TutorThread, request: TutorRequest, text: string): boolean {
  const pending = pendingMessage(thread);
  return pending?.request === request && pending.text === text;
}

/** False when a later knowledge base has dropped a term of the current question. */
function canShowQuiz(thread: TutorThread, { subject, locale }: TutorContext): boolean {
  const quiz = activeQuiz(thread);
  const question = quiz?.questions[positionIn(quiz)];
  return question !== undefined && quizExercise(question, subject.glossary, locale) !== null;
}

/** The first question without an answer, or -1. */
function positionIn(quiz: Quiz): number {
  return quiz.questions.findIndex(({ chosenId }) => chosenId === null);
}

function withAnswer(quiz: Quiz, position: number, chosenId: string): Quiz {
  const questions = quiz.questions.map((question, index) =>
    index === position ? { ...question, chosenId: question.chosenId ?? chosenId } : question,
  );
  return { ...quiz, questions };
}

/** Later than everything in the thread, also after the clock was set back. */
function timeAfter({ startedAt, topic, messages, quizzes }: TutorThread, now: number): number {
  const last = Math.max(
    startedAt,
    topic?.pinnedAt ?? 0,
    messages.at(-1)?.sentAt ?? 0,
    quizzes.at(-1)?.askedAt ?? 0,
  );
  return Math.max(now, last + 1);
}
