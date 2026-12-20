import { topicCardId } from '../cards/cards';
import {
  type Decoded,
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
import { SLUG, slug, subject } from '../knowledge/decode-subject';
import type { Subject } from '../knowledge/subject';
import type { CardProgress } from '../progress/card-progress';

export type { Problem, ProblemCode } from '../decoding/decoder';

/** Everything the app keeps in SQLite. API keys live in the OS keychain and are never part of it. */
export interface Snapshot {
  readonly schemaVersion: 3;
  /** ISO 8601, UTC. */
  readonly exportedAt: string;
  readonly settings: Readonly<Record<string, string>>;
  readonly subjects: readonly Subject[];
  readonly progress: readonly CardProgress[];
  readonly attempts: readonly ExerciseAttempt[];
}

export type ParsedSnapshot =
  | { readonly ok: true; readonly snapshot: Snapshot }
  | { readonly ok: false; readonly problems: readonly Problem[] };

/** 9999-12-31T23:59:59.999Z, which leaves room to add any review interval. */
const MAX_TIMESTAMP = 253_402_300_799_999;

const timestamp = integer((value) => value >= 0 && value <= MAX_TIMESTAMP);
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
  cardId: string(new RegExp(`^(?:topic|node|term|exercise):${SLUG}`)),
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

const contentFields = {
  exportedAt: string({ test: isUtcTimestamp }),
  settings: record(string()),
  subjects: list(subject, { uniqueBy: ['id'] }),
};
const progressField = list(cardProgress, { uniqueBy: ['subjectId', 'cardId'] });

const snapshot = refine(
  object<Snapshot>({
    schemaVersion: oneOf([3]),
    ...contentFields,
    progress: progressField,
    attempts: list(attempt, { uniqueBy: ['subjectId', 'exerciseId', 'answeredAt'] }),
  }),
  checkAttemptCards,
);

/** SQLite links an attempt to its flashcard, so the file has to bring the flashcard along. */
function checkAttemptCards({ progress, attempts }: Snapshot): Problem[] {
  const cards = new Set(progress.map(progressKey));
  return attempts.flatMap(({ subjectId, cardId }, index): Problem[] =>
    cardId === null || cards.has(progressKey({ subjectId, cardId }))
      ? []
      : [{ path: `attempts[${index}].cardId`, code: 'out-of-range' }],
  );
}

interface SnapshotVersion2 extends Omit<Snapshot, 'schemaVersion' | 'attempts'> {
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
      return toParsed(decode(snapshotVersion1, data), (old) => fromVersion2(fromVersion1(old)));
    case 2:
      return toParsed(decode(snapshotVersion2, data), fromVersion2);
    case 3:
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

function fromVersion2(old: SnapshotVersion2): Snapshot {
  return { ...old, schemaVersion: 3, attempts: [] };
}

function reject(problem: Problem): ParsedSnapshot {
  return { ok: false, problems: [problem] };
}

export function serializeSnapshot(snapshot: Snapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

/** What an import would do, counted per kind of record. Nothing is ever removed. */
export interface ImportPreview {
  readonly subjects: { readonly added: number; readonly kept: number };
  readonly progress: { readonly added: number; readonly updated: number; readonly kept: number };
  readonly attempts: { readonly added: number; readonly kept: number };
  readonly settings: { readonly added: number; readonly kept: number };
}

export function previewImport(current: Snapshot, incoming: Snapshot): ImportPreview {
  const subjectIds = new Set(current.subjects.map(({ id }) => id));
  const attemptKeys = new Set(current.attempts.map(attemptKey));
  const progressOfCard = new Map(current.progress.map((item) => [progressKey(item), item]));
  const progress = { added: 0, updated: 0, kept: 0 };
  for (const item of incoming.progress) {
    const local = progressOfCard.get(progressKey(item));
    if (local === undefined) progress.added += 1;
    else if (isLater(item, local)) progress.updated += 1;
    else progress.kept += 1;
  }
  return {
    subjects: countAdded(incoming.subjects, ({ id }) => !subjectIds.has(id)),
    progress,
    attempts: countAdded(incoming.attempts, (item) => !attemptKeys.has(attemptKey(item))),
    settings: countAdded(
      Object.keys(incoming.settings),
      (key) => !Object.hasOwn(current.settings, key),
    ),
  };
}

/** After the clock was set back, reviews share the latest date and only their count grows. */
function isLater(item: CardProgress, local: CardProgress): boolean {
  const difference = item.fsrs.reviewedAt - local.fsrs.reviewedAt;
  return difference > 0 || (difference === 0 && item.reviewCount > local.reviewCount);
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

/** `Date` is off limits in src/domain/, and it would also accept 30 February as 2 March. */
function isUtcTimestamp(text: string): boolean {
  const match =
    /^(\d{4})-(0[1-9]|1[0-2])-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/.exec(text);
  if (match === null) return false;
  const [year, month, day] = match.slice(1).map(Number);
  return day !== undefined && day >= 1 && day <= daysInMonth(Number(year), Number(month));
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}
