import { type AiFailureCode, askModel } from '../ai/ask-model';
import type { Subject } from '../domain/knowledge/subject';
import { type CardProgress, progressOf, recordReview } from '../domain/progress/card-progress';
import { buildPrompt } from '../domain/tutor/build-prompt';
import type { TutorPrompt } from '../domain/tutor/prompt';
import { keyAccountOf, type ProviderSettings } from '../domain/tutor/provider';
import type { TutorChange, TutorRequest, TutorThread } from '../domain/tutor/thread';
import { advanceTutor, startThread, type TutorEvent } from '../domain/tutor/tutor-machine';
import type { Locale } from '../i18n/translate';
import type { ApiKeySecret } from '../secrets/api-key-secret';
import type { LocalDatabase } from '../storage/database';
import { saveProgress } from '../storage/progress';
import { saveTutorChange } from '../storage/tutor';
import type { TutorUpdate } from './app-state';
import { type Exchange, IDLE, type TutorFailure } from './tutor-state';

/** Everything outside the Tutor's own logic, so tests can pass a fake clock, keychain and database. */
export interface TutorIo {
  readonly database: LocalDatabase;
  readonly readKey: (account: string) => Promise<ApiKeySecret | null>;
  readonly isOnline: () => boolean;
  readonly now: () => number;
  readonly random: () => number;
  readonly newId: () => string;
  readonly report: (update: TutorUpdate) => void;
}

/** What the student sees when acting. Requests go on with their own copy of the thread. */
export interface TutorTurn {
  readonly subject: Subject;
  readonly locale: Locale;
  readonly settings: ProviderSettings;
  /** Null before the first question about this subject. */
  readonly thread: TutorThread | null;
  readonly progress: readonly CardProgress[];
}

const TEST_PROMPT: TutorPrompt = {
  system: 'Answer with one word.',
  messages: [{ role: 'user', text: 'Say OK.' }],
};

const TEST_TIMEOUT_MS = 30_000;

/** A typed question, or a button that asks the tutor to explain again. */
export async function askTutor(
  turn: TutorTurn,
  request: TutorRequest,
  text: string,
  io: TutorIo,
  signal: AbortSignal,
): Promise<void> {
  const { subject, locale, settings } = turn;
  const blocked = await keyIn(settings, text, io);
  if (blocked !== null) {
    exchange(io, { step: 'failed', failure: blocked });
    return;
  }
  const thread = turn.thread ?? startThread(io.newId(), subject.id, io.now());
  const event: TutorEvent = { type: 'ask', request, text };
  const step = advanceTutor(thread, event, { subject, locale, now: io.now(), random: io.random });
  if (step.changes.length === 0 && step.next.type !== 'ask-model') return;
  const changes: TutorChange[] =
    turn.thread === null ? [{ type: 'start-thread', thread }, ...step.changes] : [...step.changes];
  if (changes.length > 0 && !(await save(changes, io))) return;
  // Asking again sends a saved question, and the composer may hold the next one by then.
  if (step.changes.some(({ type }) => type === 'add-message') && request === 'question') {
    io.report({ type: 'tutor', action: { type: 'sent' } });
  }
  if (step.next.type === 'ask-model') await askForReply(turn, step.thread, io, signal);
  else exchange(io, IDLE);
}

/** Sends the thread to the model and saves its answer. */
async function askForReply(
  { subject, locale, settings }: TutorTurn,
  thread: TutorThread,
  io: TutorIo,
  signal: AbortSignal,
): Promise<void> {
  exchange(io, { step: 'asking' });
  const reply = await askModel(
    { settings, prompt: buildPrompt(subject, thread, locale), signal },
    { readKey: io.readKey, isOnline: io.isOnline },
  );
  if (!reply.ok) {
    exchange(io, reply.code === 'cancelled' ? IDLE : { step: 'failed', failure: reply.code });
    return;
  }
  const event: TutorEvent = { type: 'reply', text: reply.text };
  const step = advanceTutor(thread, event, { subject, locale, now: io.now(), random: io.random });
  if (step.changes.length === 0) {
    exchange(io, { step: 'failed', failure: 'bad-response' });
    return;
  }
  if (await save(step.changes, io)) exchange(io, IDLE);
}

export async function chooseTopic(
  { subject, locale, thread }: TutorTurn,
  topicId: string,
  io: TutorIo,
): Promise<void> {
  if (thread === null) return;
  const event: TutorEvent = { type: 'choose-topic', topicId };
  const step = advanceTutor(thread, event, { subject, locale, now: io.now(), random: io.random });
  if (step.changes.length > 0 && (await save(step.changes, io))) exchange(io, IDLE);
}

/** A wrong answer also counts as a failed review of the term's card. */
export async function answerQuiz(
  { subject, locale, thread, progress }: TutorTurn,
  position: number,
  chosenId: string,
  io: TutorIo,
): Promise<void> {
  if (thread === null) return;
  const event: TutorEvent = { type: 'answer-quiz', position, chosenId };
  const step = advanceTutor(thread, event, { subject, locale, now: io.now(), random: io.random });
  if (step.changes.length === 0 || !(await save(step.changes, io))) return;
  const { candidate } = step;
  if (candidate !== null) {
    const previous = progressOf(progress, candidate.subjectId).get(candidate.cardId) ?? null;
    const reviewed = recordReview(candidate, previous, candidate.rating, io.now());
    try {
      await saveProgress(io.database, reviewed);
    } catch (error) {
      console.error('Saving a quiz answer as a review failed', error);
      exchange(io, { step: 'failed', failure: 'not-saved' });
      return;
    }
    io.report({ type: 'tutor-reviewed', progress: reviewed });
  }
  exchange(io, IDLE);
}

/** One short request. A typed key is tried before it is saved; otherwise the saved one is used. */
export async function testConnection(
  settings: ProviderSettings,
  typed: ApiKeySecret | null,
  io: Pick<TutorIo, 'readKey' | 'isOnline'>,
  signal: AbortSignal,
): Promise<'ok' | AiFailureCode> {
  const readKey = typed === null ? io.readKey : async () => typed;
  const reply = await askModel(
    { settings, prompt: TEST_PROMPT, signal, timeoutMs: TEST_TIMEOUT_MS },
    { readKey, isOnline: io.isOnline },
  );
  return reply.ok ? 'ok' : reply.code;
}

/**
 * A key without a known prefix passes `redactApiKeys`, so the text is compared with the saved key
 * itself. Null when the text may go on.
 */
async function keyIn(
  settings: ProviderSettings,
  text: string,
  { readKey }: TutorIo,
): Promise<TutorFailure | null> {
  const account = keyAccountOf(settings);
  if (account === null || text.trim() === '') return null;
  try {
    const secret = await readKey(account);
    return secret?.isIn(text) ? 'pasted-key' : null;
  } catch {
    return 'keychain';
  }
}

/** Saves in order and reports what was saved, so the screen never shows more than SQLite holds. */
async function save(changes: readonly TutorChange[], io: TutorIo): Promise<boolean> {
  exchange(io, { step: 'saving' });
  const saved: TutorChange[] = [];
  try {
    for (const change of changes) {
      await saveTutorChange(io.database, change);
      saved.push(change);
    }
  } catch (error) {
    console.error('Saving a Tutor change failed', error);
  }
  if (saved.length > 0) io.report({ type: 'tutor-changed', changes: saved });
  if (saved.length === changes.length) return true;
  exchange(io, { step: 'failed', failure: 'not-saved' });
  return false;
}

function exchange(io: TutorIo, next: Exchange): void {
  io.report({ type: 'tutor', action: { type: 'exchange', exchange: next } });
}
