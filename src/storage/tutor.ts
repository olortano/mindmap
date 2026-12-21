import { copyKnownFields, decode, describeProblems } from '../domain/decoding/decoder';
import { redactApiKeys } from '../domain/redaction/redact-api-keys';
import { tutorData } from '../domain/tutor/decode-tutor';
import { isImportable, type ProviderSettings, providerSettings } from '../domain/tutor/provider';
import type {
  QuizQuestion,
  TutorChange,
  TutorData,
  TutorMessage,
  TutorThread,
} from '../domain/tutor/thread';
import type { LocalDatabase } from './database';

interface ProviderRow {
  readonly provider: string;
  readonly model: string;
  readonly base_url: string | null;
}

interface ThreadRow {
  readonly id: string;
  readonly subject_id: string;
  readonly started_at: number;
  readonly topic_id: string | null;
  readonly pinned_at: number | null;
}

interface MessageRow {
  readonly thread_id: string;
  readonly sent_at: number;
  readonly role: string;
  readonly request: string | null;
  readonly text: string;
}

interface QuestionRow {
  readonly thread_id: string;
  readonly asked_at: number;
  readonly position: number;
  readonly term_id: string;
  readonly option_ids: string;
  readonly chosen_id: string | null;
}

const INSERT_PROVIDER =
  'INSERT INTO tutor_provider (id, provider, model, base_url) VALUES (1, ?, ?, ?) ON CONFLICT (id)';
const INSERT_THREAD = `
  INSERT INTO tutor_threads (id, subject_id, started_at, topic_id, pinned_at)
  VALUES (?, ?, ?, ?, ?) ON CONFLICT (id)`;
const QUESTION_COLUMNS = 'thread_id, asked_at, position, term_id, option_ids, chosen_id';

export async function readTutor(database: LocalDatabase): Promise<TutorData> {
  const providers = await database.select<ProviderRow[]>('SELECT * FROM tutor_provider');
  const threads = await database.select<ThreadRow[]>(
    'SELECT * FROM tutor_threads ORDER BY started_at, id',
  );
  const messages = groupBy(
    await database.select<MessageRow[]>('SELECT * FROM tutor_messages ORDER BY thread_id, sent_at'),
    ({ thread_id }) => thread_id,
  );
  const questions = groupBy(
    await database.select<QuestionRow[]>(
      'SELECT * FROM tutor_quiz_questions ORDER BY thread_id, asked_at, position',
    ),
    ({ thread_id }) => thread_id,
  );
  const [provider] = providers;
  const stored = decode(tutorData, {
    provider:
      provider === undefined
        ? null
        : { provider: provider.provider, model: provider.model, baseUrl: provider.base_url },
    threads: threads.map(({ id, subject_id, started_at, topic_id, pinned_at }) => ({
      id,
      subjectId: subject_id,
      startedAt: started_at,
      topic: topic_id === null ? null : { topicId: topic_id, pinnedAt: pinned_at },
      messages: (messages.get(id) ?? []).map(({ role, request, text, sent_at }) => ({
        role,
        request,
        text,
        sentAt: sent_at,
      })),
      quizzes: [...groupBy(questions.get(id) ?? [], ({ asked_at }) => asked_at)].map(
        ([askedAt, rows]) => ({ askedAt, questions: rows.map(toQuestion) }),
      ),
    })),
  });
  if (!stored.ok) {
    throw new RangeError(`SQLite holds broken Tutor data: ${describeProblems(stored.problems)}`);
  }
  return stored.value;
}

/** One statement for each change, because the SQL plugin cannot hold a transaction across calls. */
export async function saveTutorChange(database: LocalDatabase, change: TutorChange): Promise<void> {
  switch (change.type) {
    case 'start-thread': {
      const { thread } = change;
      if (thread.messages.length > 0 || thread.quizzes.length > 0) {
        throw new RangeError('A thread starts empty: save its messages and quizzes as changes.');
      }
      await database.execute(`${INSERT_THREAD} DO NOTHING`, toThreadValues(thread));
      return;
    }
    case 'add-message':
      await addMessage(database, change.threadId, change.message);
      return;
    case 'pin-topic':
      await database.execute('UPDATE tutor_threads SET topic_id = ?, pinned_at = ? WHERE id = ?', [
        change.topic.topicId,
        change.topic.pinnedAt,
        change.threadId,
      ]);
      return;
    case 'start-quiz': {
      const { askedAt, questions } = change.quiz;
      await database.execute(
        `INSERT INTO tutor_quiz_questions (${QUESTION_COLUMNS})
        VALUES ${questions.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}
        ON CONFLICT (thread_id, asked_at, position) DO NOTHING`,
        questions.flatMap((question, position) =>
          toQuestionValues(change.threadId, askedAt, position, question),
        ),
      );
      return;
    }
    case 'answer-quiz':
      await database.execute(
        `UPDATE tutor_quiz_questions SET chosen_id = ?
        WHERE thread_id = ? AND asked_at = ? AND position = ? AND chosen_id IS NULL`,
        [change.chosenId, change.threadId, change.askedAt, change.position],
      );
      return;
  }
}

export async function saveProvider(
  database: LocalDatabase,
  settings: ProviderSettings,
): Promise<void> {
  await database.execute(
    `${INSERT_PROVIDER} DO UPDATE SET
      provider = excluded.provider, model = excluded.model, base_url = excluded.base_url`,
    toProviderValues(settings),
  );
}

export async function importProvider(
  database: LocalDatabase,
  settings: ProviderSettings,
): Promise<void> {
  if (!isImportable(settings)) return;
  await database.execute(`${INSERT_PROVIDER} DO NOTHING`, toProviderValues(settings));
}

/**
 * Adds what the thread here lacks. Only a later pin replaces something. Two messages with the same
 * time cannot both stay, so when a conversation went on in two copies, one of them is left out.
 */
export async function importThread(database: LocalDatabase, thread: TutorThread): Promise<void> {
  await database.execute(
    `${INSERT_THREAD} DO UPDATE SET topic_id = excluded.topic_id, pinned_at = excluded.pinned_at
    WHERE excluded.pinned_at > ifnull(tutor_threads.pinned_at, -1)`,
    toThreadValues(thread),
  );
  for (const message of thread.messages) await addMessage(database, thread.id, message);
  for (const { askedAt, questions } of thread.quizzes) {
    for (const [position, question] of questions.entries()) {
      await importQuestion(database, toQuestionValues(thread.id, askedAt, position, question));
    }
  }
}

/** An answer belongs to its options, so it fills in only the very same question. */
async function importQuestion(
  database: LocalDatabase,
  values: ReturnType<typeof toQuestionValues>,
): Promise<void> {
  await database.execute(
    `INSERT INTO tutor_quiz_questions (${QUESTION_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (thread_id, asked_at, position) DO UPDATE SET chosen_id = excluded.chosen_id
    WHERE tutor_quiz_questions.chosen_id IS NULL
      AND tutor_quiz_questions.term_id = excluded.term_id
      AND tutor_quiz_questions.option_ids = excluded.option_ids`,
    values,
  );
}

async function addMessage(
  database: LocalDatabase,
  threadId: string,
  { sentAt, role, request, text }: TutorMessage,
): Promise<void> {
  await database.execute(
    `INSERT INTO tutor_messages (thread_id, sent_at, role, request, text) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (thread_id, sent_at) DO NOTHING`,
    [threadId, sentAt, role, request, redactApiKeys(text)],
  );
}

/** Throws on settings that the decoder refuses, such as a model name that holds an API key. */
function toProviderValues(settings: ProviderSettings) {
  const { provider, model, baseUrl } = copyKnownFields(providerSettings, settings);
  return [provider, model, baseUrl];
}

function toThreadValues({ id, subjectId, startedAt, topic }: TutorThread) {
  return [id, subjectId, startedAt, topic?.topicId ?? null, topic?.pinnedAt ?? null];
}

function toQuestionValues(
  threadId: string,
  askedAt: number,
  position: number,
  { termId, optionIds, chosenId }: QuizQuestion,
) {
  return [threadId, askedAt, position, termId, JSON.stringify(optionIds), chosenId];
}

function toQuestion({ position, term_id, option_ids, chosen_id }: QuestionRow, index: number) {
  // Answers are saved by position, so a gap would send them to another question.
  if (position !== index) throw new RangeError(`SQLite holds a quiz without question ${index}`);
  const optionIds: unknown = JSON.parse(option_ids);
  return { termId: term_id, optionIds, chosenId: chosen_id };
}

function groupBy<Row, Key>(rows: readonly Row[], keyOf: (row: Row) => Key): Map<Key, Row[]> {
  const groups = new Map<Key, Row[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group === undefined) groups.set(keyOf(row), [row]);
    else group.push(row);
  }
  return groups;
}
