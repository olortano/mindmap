import { daysInMonth, parseCivilDate, parseClockTime } from '../calendar/civil-date';
import { topicCardId } from '../cards/cards';
import { topicRecord } from '../course/decode-topic';
import type { TopicRecord } from '../course/topic';
import {
  type Decoded,
  type Decoder,
  decode,
  integer,
  isRecord,
  list,
  nullable,
  number,
  object,
  oneOf,
  type Problem,
  record,
  refine,
  string,
} from '../decoding/decoder';
import type { ExerciseAttempt } from '../exercises/attempt';
import {
  type FsrsState,
  MAX_DIFFICULTY,
  MAX_STABILITY,
  MIN_DIFFICULTY,
  MIN_STABILITY,
} from '../fsrs/fsrs-state';
import { type KbDraft, kbDraft } from '../kb-contrib/draft';
import { studySet } from '../kb-intake/decode-study-set';
import type { StudySet } from '../kb-intake/study-set';
import { SLUG, slug, subject } from '../knowledge/decode-subject';
import type { LocalizedText, Subject } from '../knowledge/subject';
import { openTest } from '../open-test/decode-open-test';
import type { OpenTest } from '../open-test/open-test';
import {
  EMPTY_ORGANIZER,
  ENTRY_KINDS,
  type Organizer,
  type OrganizerEntry,
  type StudyCheck,
} from '../organizer/entry';
import type { CardProgress } from '../progress/card-progress';
import { redactApiKeys } from '../redaction/redact-api-keys';
import { tutorData } from '../tutor/decode-tutor';
import { isImportable } from '../tutor/provider';
import { EMPTY_TUTOR, type QuizQuestion, type TutorData, type TutorThread } from '../tutor/thread';
import { timestamp, UUID } from './fields';

export type { Problem, ProblemCode } from '../decoding/decoder';

/**
 * Everything the app keeps in SQLite. API keys and the GitHub token live in the OS keychain and are
 * never part of it.
 */
export interface Snapshot {
  readonly schemaVersion: 9;
  /** ISO 8601, UTC. */
  readonly exportedAt: string;
  readonly settings: Readonly<Record<string, string>>;
  readonly subjects: readonly Subject[];
  readonly progress: readonly CardProgress[];
  readonly attempts: readonly ExerciseAttempt[];
  readonly organizer: Organizer;
  readonly tutor: TutorData;
  readonly kbDrafts: readonly KbDraft[];
  readonly studySets: readonly StudySet[];
  /** With the text of their files, never the files themselves. */
  readonly topics: readonly TopicRecord[];
  readonly openTests: readonly OpenTest[];
}

export type ParsedSnapshot =
  | { readonly ok: true; readonly snapshot: Snapshot }
  | { readonly ok: false; readonly problems: readonly Problem[] };

const count = (min: number) => integer((value) => value >= min && value <= Number.MAX_SAFE_INTEGER);

const reviewFields = {
  mastery: number((value) => value >= 0 && value <= 1),
  reviewCount: count(1),
  fsrs: object<FsrsState>({
    stability: number((value) => value >= MIN_STABILITY && value <= MAX_STABILITY),
    difficulty: number((value) => value >= MIN_DIFFICULTY && value <= MAX_DIFFICULTY),
    reviewedAt: timestamp,
  }),
};

const cardProgress = object<CardProgress>({
  subjectId: slug,
  cardId: string(new RegExp(`^(?:topic|node|term|exercise|flashcard):${SLUG}`)),
  ...reviewFields,
});

const attempt = refine(
  object<ExerciseAttempt>({
    subjectId: slug,
    exerciseId: slug,
    answeredAt: timestamp,
    variant: count(1),
    answer: number(),
    unit: string(),
    outcome: oneOf(['correct', 'wrong-value', 'wrong-unit']),
    hintsUsed: count(0),
    cardId: nullable(string(new RegExp(`^exercise:${SLUG}`))),
  }),
  ({ outcome, cardId }) =>
    outcome !== 'correct' && cardId === null ? [{ path: 'cardId', code: 'missing' }] : [],
);

const SUBJECT_SLUG = '(?=[^/]{1,64}/)[a-z0-9]+(?:-[a-z0-9]+)*';
const civilDay = parsed(parseCivilDate);
const boolean: Decoder<boolean> = (value, path, problems) => {
  if (typeof value === 'boolean') return value;
  problems.push({ path, code: 'wrong-type' });
  return undefined;
};

const organizerEntry = object<OrganizerEntry>({
  id: string(new RegExp(`^${UUID}`)),
  subjectId: nullable(slug),
  kind: oneOf(ENTRY_KINDS),
  note: string(),
  date: civilDay,
  time: nullable(parsed(parseClockTime)),
  weight: integer((value) => value >= 1 && value <= 100),
  isCompleted: boolean,
  updatedAt: timestamp,
});

const studyCheck = object<StudyCheck>({
  day: civilDay,
  taskId: string(new RegExp(`^(?:topic:${SUBJECT_SLUG}/${SLUG}|entry:${UUID})`)),
});

const contentFields = {
  exportedAt: string({ test: isUtcTimestamp }),
  settings: record(string()),
  subjects: list(subject, { uniqueBy: ['id'] }),
};
const progressField = list(cardProgress, { uniqueBy: ['subjectId', 'cardId'] });
const attemptsField = list(attempt, { uniqueBy: ['subjectId', 'exerciseId', 'answeredAt'] });

const organizerField = object<Organizer>({
  entries: list(organizerEntry, { uniqueBy: ['id'] }),
  checks: list(studyCheck, { uniqueBy: ['day', 'taskId'] }),
});

/** The storage refuses a subject that looks like an API key, and an import must not stop halfway. */
const importedDraft = refine(kbDraft, ({ subjectId }) =>
  redactApiKeys(subjectId) === subjectId ? [] : [{ path: 'subjectId', code: 'bad-format' }],
);

const draftsField = list(importedDraft, { uniqueBy: ['id'] });
const topicsField = list(topicRecord, { uniqueBy: ['id'] });

const snapshot = refine(
  object<Snapshot>({
    schemaVersion: oneOf([9]),
    ...contentFields,
    progress: progressField,
    attempts: attemptsField,
    organizer: organizerField,
    tutor: tutorData,
    kbDrafts: draftsField,
    studySets: list(studySet),
    topics: topicsField,
    openTests: list(openTest, { uniqueBy: ['id'] }),
  }),
  (data) => [...checkAttemptCards(data), ...checkStudySubjects(data)],
);

function checkStudySubjects({ studySets }: Pick<Snapshot, 'studySets'>): Problem[] {
  const seen = new Set<string>();
  return studySets.flatMap(({ subject: { id } }, index): Problem[] => {
    const isRepeated = seen.has(id);
    seen.add(id);
    return isRepeated ? [{ path: `studySets[${index}].subject.id`, code: 'duplicate' }] : [];
  });
}

/** SQLite links an attempt to its flashcard, so the file has to bring the flashcard along. */
function checkAttemptCards({
  progress,
  attempts,
}: Pick<Snapshot, 'progress' | 'attempts'>): Problem[] {
  const cards = new Set(progress.map(progressKey));
  return attempts.flatMap(({ subjectId, cardId }, index): Problem[] =>
    cardId === null || cards.has(progressKey({ subjectId, cardId }))
      ? []
      : [{ path: `attempts[${index}].cardId`, code: 'out-of-range' }],
  );
}

interface SnapshotVersion8 extends Omit<Snapshot, 'schemaVersion' | 'openTests'> {
  readonly schemaVersion: 8;
}

const snapshotVersion8 = refine(
  object<SnapshotVersion8>({
    schemaVersion: oneOf([8]),
    ...contentFields,
    progress: progressField,
    attempts: attemptsField,
    organizer: organizerField,
    tutor: tutorData,
    kbDrafts: draftsField,
    studySets: list(studySet),
    topics: topicsField,
  }),
  (data) => [...checkAttemptCards(data), ...checkStudySubjects(data)],
);

interface SnapshotVersion7 extends Omit<SnapshotVersion8, 'schemaVersion' | 'topics'> {
  readonly schemaVersion: 7;
}

const snapshotVersion7 = refine(
  object<SnapshotVersion7>({
    schemaVersion: oneOf([7]),
    ...contentFields,
    progress: progressField,
    attempts: attemptsField,
    organizer: organizerField,
    tutor: tutorData,
    kbDrafts: draftsField,
    studySets: list(studySet),
  }),
  (data) => [...checkAttemptCards(data), ...checkStudySubjects(data)],
);

interface SnapshotVersion6 extends Omit<SnapshotVersion7, 'schemaVersion' | 'studySets'> {
  readonly schemaVersion: 6;
}

const snapshotVersion6 = refine(
  object<SnapshotVersion6>({
    schemaVersion: oneOf([6]),
    ...contentFields,
    progress: progressField,
    attempts: attemptsField,
    organizer: organizerField,
    tutor: tutorData,
    kbDrafts: draftsField,
  }),
  checkAttemptCards,
);

interface SnapshotVersion5 extends Omit<SnapshotVersion6, 'schemaVersion' | 'kbDrafts'> {
  readonly schemaVersion: 5;
}

const snapshotVersion5 = refine(
  object<SnapshotVersion5>({
    schemaVersion: oneOf([5]),
    ...contentFields,
    progress: progressField,
    attempts: attemptsField,
    organizer: organizerField,
    tutor: tutorData,
  }),
  checkAttemptCards,
);

interface SnapshotVersion4 extends Omit<SnapshotVersion5, 'schemaVersion' | 'tutor'> {
  readonly schemaVersion: 4;
}

const snapshotVersion4 = refine(
  object<SnapshotVersion4>({
    schemaVersion: oneOf([4]),
    ...contentFields,
    progress: progressField,
    attempts: attemptsField,
    organizer: organizerField,
  }),
  checkAttemptCards,
);

interface SnapshotVersion3 extends Omit<SnapshotVersion4, 'schemaVersion' | 'organizer'> {
  readonly schemaVersion: 3;
}

const snapshotVersion3 = refine(
  object<SnapshotVersion3>({
    schemaVersion: oneOf([3]),
    ...contentFields,
    progress: progressField,
    attempts: attemptsField,
  }),
  checkAttemptCards,
);

interface SnapshotVersion2 extends Omit<SnapshotVersion3, 'schemaVersion' | 'attempts'> {
  readonly schemaVersion: 2;
}

const snapshotVersion2 = object<SnapshotVersion2>({
  schemaVersion: oneOf([2]),
  ...contentFields,
  progress: progressField,
});

interface TopicProgress extends Omit<CardProgress, 'cardId'> {
  readonly topicId: string;
}

interface SnapshotVersion1 extends Omit<SnapshotVersion2, 'schemaVersion' | 'progress'> {
  readonly schemaVersion: 1;
  readonly progress: readonly TopicProgress[];
}

const snapshotVersion1 = object<SnapshotVersion1>({
  schemaVersion: oneOf([1]),
  ...contentFields,
  progress: list(object<TopicProgress>({ subjectId: slug, topicId: slug, ...reviewFields }), {
    uniqueBy: ['subjectId', 'topicId'],
  }),
});

/** Reads a file of any version so far. The result is always of this version. */
export function parseSnapshot(json: string): ParsedSnapshot {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return reject({ path: '', code: 'not-json' });
  }
  if (!isRecord(data)) return reject({ path: '', code: 'wrong-type' });
  switch (data.schemaVersion) {
    case 1:
      return toParsed(decode(snapshotVersion1, data), (old) =>
        fromVersion8(
          fromVersion7(
            fromVersion6(fromVersion5(fromVersion4(fromVersion3(fromVersion2(fromVersion1(old)))))),
          ),
        ),
      );
    case 2:
      return toParsed(decode(snapshotVersion2, data), (old) =>
        fromVersion8(
          fromVersion7(fromVersion6(fromVersion5(fromVersion4(fromVersion3(fromVersion2(old)))))),
        ),
      );
    case 3:
      return toParsed(decode(snapshotVersion3, data), (old) =>
        fromVersion8(fromVersion7(fromVersion6(fromVersion5(fromVersion4(fromVersion3(old)))))),
      );
    case 4:
      return toParsed(decode(snapshotVersion4, data), (old) =>
        fromVersion8(fromVersion7(fromVersion6(fromVersion5(fromVersion4(old))))),
      );
    case 5:
      return toParsed(decode(snapshotVersion5, data), (old) =>
        fromVersion8(fromVersion7(fromVersion6(fromVersion5(old)))),
      );
    case 6:
      return toParsed(decode(snapshotVersion6, data), (old) =>
        fromVersion8(fromVersion7(fromVersion6(old))),
      );
    case 7:
      return toParsed(decode(snapshotVersion7, data), (old) => fromVersion8(fromVersion7(old)));
    case 8:
      return toParsed(decode(snapshotVersion8, data), (old) => fromVersion8(old));
    case 9:
      return toParsed(decode(snapshot, data), (current) => current);
    default: {
      const code = Object.hasOwn(data, 'schemaVersion') ? 'unsupported-version' : 'missing';
      return reject({ path: 'schemaVersion', code });
    }
  }
}

function toParsed<T>(result: Decoded<T>, upgrade: (value: T) => Snapshot): ParsedSnapshot {
  return result.ok ? { ok: true, snapshot: upgrade(result.value) } : result;
}

function fromVersion1(old: SnapshotVersion1): SnapshotVersion2 {
  return {
    ...old,
    schemaVersion: 2,
    progress: old.progress.map(({ subjectId, topicId, ...review }) => ({
      subjectId,
      cardId: topicCardId(topicId),
      ...review,
    })),
  };
}

function fromVersion2(old: SnapshotVersion2): SnapshotVersion3 {
  return { ...old, schemaVersion: 3, attempts: [] };
}

function fromVersion3(old: SnapshotVersion3): SnapshotVersion4 {
  return { ...old, schemaVersion: 4, organizer: EMPTY_ORGANIZER };
}

function fromVersion4(old: SnapshotVersion4): SnapshotVersion5 {
  return { ...old, schemaVersion: 5, tutor: EMPTY_TUTOR };
}

function fromVersion5(old: SnapshotVersion5): SnapshotVersion6 {
  return { ...old, schemaVersion: 6, kbDrafts: [] };
}

function fromVersion6(old: SnapshotVersion6): SnapshotVersion7 {
  return { ...old, schemaVersion: 7, studySets: [] };
}

function fromVersion7(old: SnapshotVersion7): SnapshotVersion8 {
  return { ...old, schemaVersion: 8, topics: [] };
}

function fromVersion8(old: SnapshotVersion8): Snapshot {
  return { ...old, schemaVersion: 9, openTests: [] };
}

function reject(problem: Problem): ParsedSnapshot {
  return { ok: false, problems: [problem] };
}

export function serializeSnapshot(snapshot: Snapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

/** What an import would do, counted per kind of record. */
export interface ImportPreview {
  readonly subjects: { readonly added: number; readonly kept: number };
  readonly progress: { readonly added: number; readonly updated: number; readonly kept: number };
  readonly attempts: { readonly added: number; readonly kept: number };
  readonly entries: { readonly added: number; readonly updated: number; readonly kept: number };
  readonly checks: { readonly added: number; readonly kept: number };
  /** A thread counts as updated when anything in it would change. */
  readonly threads: { readonly added: number; readonly updated: number; readonly kept: number };
  readonly drafts: { readonly added: number; readonly updated: number; readonly kept: number };
  readonly studySets: { readonly added: number; readonly updated: number; readonly kept: number };
  /** A topic counts as updated when it, one of its files or its map would change. */
  readonly topics: { readonly added: number; readonly updated: number; readonly kept: number };
  readonly openTests: { readonly added: number; readonly kept: number };
  /** The titles of the local study sets whose texts the import replaces. */
  readonly replacedSets: readonly LocalizedText[];
  /** The provider settings of the Tutor count as one more setting. */
  readonly settings: { readonly added: number; readonly kept: number };
}

export function previewImport(current: Snapshot, incoming: Snapshot): ImportPreview {
  const subjectIds = new Set(current.subjects.map(({ id }) => id));
  const attemptKeys = new Set(current.attempts.map(attemptKey));
  const progressOfCard = new Map(current.progress.map((item) => [progressKey(item), item]));
  const entryOfId = new Map(current.organizer.entries.map((entry) => [entry.id, entry]));
  const checkKeys = new Set(current.organizer.checks.map(checkKey));
  const threadOfId = new Map(current.tutor.threads.map((thread) => [thread.id, thread]));
  const draftOfId = new Map(current.kbDrafts.map((draft) => [draft.id, draft]));
  const setOfId = new Map(current.studySets.map((set) => [set.subject.id, set]));
  const openTestIds = new Set(current.openTests.map(({ id }) => id));
  const topicOfId = new Map(current.topics.map((topic) => [topic.id, topic]));
  const settings = countAdded(
    Object.keys(incoming.settings),
    (key) => !Object.hasOwn(current.settings, key),
  );
  const provider = countAdded(
    incoming.tutor.provider === null ? [] : [incoming.tutor.provider],
    (settings) => current.tutor.provider === null && isImportable(settings),
  );
  return {
    subjects: countAdded(incoming.subjects, ({ id }) => !subjectIds.has(id)),
    progress: countChanged(
      incoming.progress,
      (item) => progressOfCard.get(progressKey(item)),
      isLaterReview,
    ),
    attempts: countAdded(incoming.attempts, (item) => !attemptKeys.has(attemptKey(item))),
    entries: countChanged(incoming.organizer.entries, ({ id }) => entryOfId.get(id), isLaterChange),
    checks: countAdded(incoming.organizer.checks, (check) => !checkKeys.has(checkKey(check))),
    threads: countChanged(incoming.tutor.threads, ({ id }) => threadOfId.get(id), addsToThread),
    drafts: countChanged(incoming.kbDrafts, ({ id }) => draftOfId.get(id), isLaterChange),
    studySets: countChanged(
      incoming.studySets,
      ({ subject }) => setOfId.get(subject.id),
      isLaterSet,
    ),
    topics: countChanged(incoming.topics, ({ id }) => topicOfId.get(id), changesTopic),
    openTests: countAdded(incoming.openTests, ({ id }) => !openTestIds.has(id)),
    replacedSets: incoming.studySets.flatMap((set) => {
      const local = setOfId.get(set.subject.id);
      return local !== undefined && isLaterSet(set, local) ? [local.subject.title] : [];
    }),
    settings: { added: settings.added + provider.added, kept: settings.kept + provider.kept },
  };
}

interface Changed {
  readonly updatedAt: number;
}

function isLaterChange(item: Changed, local: Changed): boolean {
  return item.updatedAt > local.updatedAt;
}

function isLaterSet(set: StudySet, local: StudySet): boolean {
  return set.appliedAt > local.appliedAt;
}

/** After the clock was set back, reviews share the latest date and only their count grows. */
function isLaterReview(item: CardProgress, local: CardProgress): boolean {
  const difference = item.fsrs.reviewedAt - local.fsrs.reviewedAt;
  return difference > 0 || (difference === 0 && item.reviewCount > local.reviewCount);
}

function changesTopic(topic: TopicRecord, local: TopicRecord): boolean {
  if (isLaterChange(topic, local)) return true;
  const addedAt = new Map(local.files.map((file) => [file.name, file.addedAt]));
  if (topic.files.some((file) => file.addedAt > (addedAt.get(file.name) ?? -1))) return true;
  return topic.map !== null && (local.map === null || isLaterSet(topic.map.set, local.map.set));
}

function addsToThread({ topic, messages, quizzes }: TutorThread, local: TutorThread): boolean {
  if (topic !== null && (local.topic === null || topic.pinnedAt > local.topic.pinnedAt)) {
    return true;
  }
  const sentAt = new Set(local.messages.map((message) => message.sentAt));
  if (messages.some((message) => !sentAt.has(message.sentAt))) return true;
  const questionsOf = new Map(local.quizzes.map((quiz) => [quiz.askedAt, quiz.questions]));
  return quizzes.some(({ askedAt, questions }) =>
    questions.some((question, position) =>
      addsToQuiz(question, questionsOf.get(askedAt)?.[position]),
    ),
  );
}

function addsToQuiz(question: QuizQuestion, local: QuizQuestion | undefined): boolean {
  if (local === undefined) return true;
  return (
    question.chosenId !== null &&
    local.chosenId === null &&
    question.termId === local.termId &&
    question.optionIds.join() === local.optionIds.join()
  );
}

function countChanged<T>(
  items: readonly T[],
  localOf: (item: T) => T | undefined,
  isLater: (item: T, local: T) => boolean,
) {
  const counts = { added: 0, updated: 0, kept: 0 };
  for (const item of items) {
    const local = localOf(item);
    if (local === undefined) counts.added += 1;
    else if (isLater(item, local)) counts.updated += 1;
    else counts.kept += 1;
  }
  return counts;
}

function countAdded<T>(items: readonly T[], isNew: (item: T) => boolean) {
  const added = items.filter(isNew).length;
  return { added, kept: items.length - added };
}

function progressKey({ subjectId, cardId }: Pick<CardProgress, 'subjectId' | 'cardId'>): string {
  return `${subjectId}/${cardId}`;
}

function attemptKey({ subjectId, exerciseId, answeredAt }: ExerciseAttempt): string {
  return `${subjectId}/${exerciseId}/${answeredAt}`;
}

function checkKey({ day, taskId }: StudyCheck): string {
  return `${day}/${taskId}`;
}

function parsed<T extends string>(parse: (text: string) => T | null): Decoder<T> {
  const text = string({ test: (value) => parse(value) !== null });
  return (value, path, problems) => {
    const valid = text(value, path, problems);
    return valid === undefined ? undefined : (parse(valid) ?? undefined);
  };
}

/** `Date` is off limits in src/domain/, and it would also accept 30 February as 2 March. */
function isUtcTimestamp(text: string): boolean {
  const match =
    /^(\d{4})-(0[1-9]|1[0-2])-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/.exec(text);
  if (match === null) return false;
  const [year, month, day] = match.slice(1).map(Number);
  return day !== undefined && day >= 1 && day <= daysInMonth(Number(year), Number(month));
}
