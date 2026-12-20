import { topicCardId } from '../cards/cards';
import {
  decode,
  integer,
  isRecord,
  list,
  number,
  object,
  oneOf,
  type Problem,
  record,
  string,
} from '../decoding/decoder';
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
  readonly schemaVersion: 2;
  /** ISO 8601, UTC. */
  readonly exportedAt: string;
  readonly settings: Readonly<Record<string, string>>;
  readonly subjects: readonly Subject[];
  readonly progress: readonly CardProgress[];
}

export type ParsedSnapshot =
  | { readonly ok: true; readonly snapshot: Snapshot }
  | { readonly ok: false; readonly problems: readonly Problem[] };

/** 9999-12-31T23:59:59.999Z, which leaves room to add any review interval. */
const MAX_TIMESTAMP = 253_402_300_799_999;

const reviewFields = {
  mastery: number((value) => value >= 0 && value <= 1),
  reviewCount: integer((value) => value >= 1 && value <= Number.MAX_SAFE_INTEGER),
  fsrs: object<FsrsState>({
    stability: number((value) => value >= MIN_STABILITY && value <= MAX_STABILITY),
    difficulty: number((value) => value >= MIN_DIFFICULTY && value <= MAX_DIFFICULTY),
    reviewedAt: integer((value) => value >= 0 && value <= MAX_TIMESTAMP),
  }),
};

const cardProgress = object<CardProgress>({
  subjectId: slug,
  cardId: string(new RegExp(`^(?:topic|node|term):${SLUG}`)),
  ...reviewFields,
});

const contentFields = {
  exportedAt: string({ test: isUtcTimestamp }),
  settings: record(string()),
  subjects: list(subject, { uniqueBy: ['id'] }),
};

const snapshot = object<Snapshot>({
  schemaVersion: oneOf([2]),
  ...contentFields,
  progress: list(cardProgress, { uniqueBy: ['subjectId', 'cardId'] }),
});

interface TopicProgress extends Omit<CardProgress, 'cardId'> {
  readonly topicId: string;
}

interface SnapshotVersion1 extends Omit<Snapshot, 'schemaVersion' | 'progress'> {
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

/** Reads a file of this version or of version 1. The result is always of this version. */
export function parseSnapshot(json: string): ParsedSnapshot {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return reject({ path: '', code: 'not-json' });
  }
  if (isRecord(data) && data.schemaVersion === 1) {
    const result = decode(snapshotVersion1, data);
    return result.ok ? { ok: true, snapshot: upgrade(result.value) } : result;
  }
  if (isRecord(data) && data.schemaVersion !== 2) {
    const code = Object.hasOwn(data, 'schemaVersion') ? 'unsupported-version' : 'missing';
    return reject({ path: 'schemaVersion', code });
  }
  const result = decode(snapshot, data);
  return result.ok ? { ok: true, snapshot: result.value } : result;
}

function upgrade(old: SnapshotVersion1): Snapshot {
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
  readonly settings: { readonly added: number; readonly kept: number };
}

export function previewImport(current: Snapshot, incoming: Snapshot): ImportPreview {
  const subjectIds = new Set(current.subjects.map(({ id }) => id));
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

function progressKey({ subjectId, cardId }: CardProgress): string {
  return `${subjectId}/${cardId}`;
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
