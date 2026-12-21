import {
  type Decoder,
  list,
  nullable,
  object,
  oneOf,
  type Problem,
  refine,
  string,
} from '../decoding/decoder';
import { slug } from '../knowledge/decode-subject';
import { redactApiKeys } from '../redaction/redact-api-keys';
import { timestamp, UUID } from '../snapshot/fields';
import { providerSettings } from './provider';
import {
  type PinnedTopic,
  type Quiz,
  type QuizQuestion,
  TUTOR_REQUESTS,
  type TutorData,
  type TutorMessage,
  type TutorThread,
} from './thread';

// These rules are never looser than the CHECKs of 0006_tutor.sql, or an import would stop halfway.

const anyText = string();
const textWithoutApiKeys: Decoder<string> = (value, path, problems) => {
  const text = anyText(value, path, problems);
  return text === undefined ? undefined : redactApiKeys(text);
};

interface MessageFields {
  readonly role: TutorMessage['role'];
  readonly request: TutorMessage['request'];
  readonly text: string;
  readonly sentAt: number;
}

const messageFields = refine(
  object<MessageFields>({
    role: oneOf(['student', 'tutor']),
    request: nullable(oneOf(TUTOR_REQUESTS)),
    text: textWithoutApiKeys,
    sentAt: timestamp,
  }),
  checkMessage,
);

/** `messageFields` has already checked that the request belongs to the role. */
const tutorMessage = messageFields as Decoder<TutorMessage>;

function checkMessage({ role, request, text }: MessageFields): Problem[] {
  const problems: Problem[] = [];
  if (role === 'student' && request === null) problems.push({ path: 'request', code: 'missing' });
  if (role === 'tutor' && request !== null) {
    problems.push({ path: 'request', code: 'out-of-range' });
  }
  const isButton = request !== null && request !== 'question';
  if (isButton !== (text === '')) problems.push({ path: 'text', code: 'bad-format' });
  return problems;
}

const quizQuestion = refine(
  object<QuizQuestion>({
    termId: slug,
    optionIds: list(slug, { min: 2, max: 4 }),
    chosenId: nullable(slug),
  }),
  checkOptions,
);

function checkOptions({ termId, optionIds, chosenId }: QuizQuestion): Problem[] {
  const problems = optionIds.flatMap((id, index): Problem[] =>
    optionIds.indexOf(id) === index ? [] : [{ path: `optionIds[${index}]`, code: 'duplicate' }],
  );
  if (!optionIds.includes(termId)) problems.push({ path: 'termId', code: 'out-of-range' });
  if (chosenId !== null && !optionIds.includes(chosenId)) {
    problems.push({ path: 'chosenId', code: 'out-of-range' });
  }
  return problems;
}

const tutorThread = object<TutorThread>({
  id: string(new RegExp(`^${UUID}`)),
  subjectId: slug,
  startedAt: timestamp,
  topic: nullable(object<PinnedTopic>({ topicId: slug, pinnedAt: timestamp })),
  messages: list(tutorMessage, { uniqueBy: ['sentAt'] }),
  quizzes: list(object<Quiz>({ askedAt: timestamp, questions: list(quizQuestion, { min: 1 }) }), {
    uniqueBy: ['askedAt'],
  }),
});

/** Accepts threads, messages and quizzes in any order, because SQLite sorts them. */
export const tutorData = object<TutorData>({
  provider: nullable(providerSettings),
  threads: list(tutorThread, { uniqueBy: ['id'] }),
});
