import type { CivilDate, ClockTime } from '../calendar/civil-date';

export const ENTRY_KINDS = ['exam', 'credit', 'test', 'quiz', 'project', 'deadline'] as const;
/** `test` is a kolokwium and `credit` a zaliczenie. `deadline` is anything else with a date. */
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** Share of the final grade in percent, used until the student types another one. */
export const DEFAULT_WEIGHTS: Readonly<Record<EntryKind, number>> = {
  exam: 60,
  credit: 50,
  test: 40,
  project: 30,
  deadline: 20,
  quiz: 10,
};

export interface EntryDraft {
  /** Null when no subject in the app matches. The name is then in `note`. */
  readonly subjectId: string | null;
  readonly kind: EntryKind;
  /** The student's own words that mean nothing else. May be empty. */
  readonly note: string;
  readonly date: CivilDate;
  readonly time: ClockTime | null;
  /** Share of the final grade in percent, a whole number from 1 to 100. */
  readonly weight: number;
}

export interface OrganizerEntry extends EntryDraft {
  readonly id: string;
  readonly isCompleted: boolean;
  /** Epoch milliseconds. An import keeps the version that changed later. */
  readonly updatedAt: number;
}

export interface StudyCheck {
  readonly day: CivilDate;
  readonly taskId: string;
}

export interface Organizer {
  readonly entries: readonly OrganizerEntry[];
  readonly checks: readonly StudyCheck[];
}

export const EMPTY_ORGANIZER: Organizer = { entries: [], checks: [] };

/** Saving one twice gives the same result as saving it once. */
export type OrganizerChange =
  | { readonly type: 'save-entry'; readonly entry: OrganizerEntry }
  | { readonly type: 'remove-entry'; readonly entry: OrganizerEntry }
  | { readonly type: 'check'; readonly check: StudyCheck }
  | { readonly type: 'uncheck'; readonly check: StudyCheck };

export function applyChange(organizer: Organizer, change: OrganizerChange): Organizer {
  const { entries, checks } = organizer;
  switch (change.type) {
    case 'save-entry':
      return { ...organizer, entries: [...withoutEntry(entries, change.entry), change.entry] };
    case 'remove-entry':
      return { ...organizer, entries: withoutEntry(entries, change.entry) };
    case 'check':
      return { ...organizer, checks: [...withoutCheck(checks, change.check), change.check] };
    case 'uncheck':
      return { ...organizer, checks: withoutCheck(checks, change.check) };
  }
}

export function createEntry(draft: EntryDraft, id: string, now: number): OrganizerEntry {
  return { ...draft, id, isCompleted: false, updatedAt: now };
}

export function withCompletion(
  entry: OrganizerEntry,
  isCompleted: boolean,
  now: number,
): OrganizerEntry {
  return { ...entry, isCompleted, updatedAt: changedAt(entry, now) };
}

export function withDraft(entry: OrganizerEntry, draft: EntryDraft, now: number): OrganizerEntry {
  return { ...entry, ...draft, updatedAt: changedAt(entry, now) };
}

/** After the clock was set back, the change still counts as later than the version before it. */
function changedAt({ updatedAt }: OrganizerEntry, now: number): number {
  return Math.max(now, updatedAt + 1);
}

export function topicTaskId(subjectId: string, topicId: string): string {
  return `topic:${subjectId}/${topicId}`;
}

export function entryTaskId(entryId: string): string {
  return `entry:${entryId}`;
}

function withoutEntry(
  entries: readonly OrganizerEntry[],
  { id }: OrganizerEntry,
): readonly OrganizerEntry[] {
  return entries.filter((entry) => entry.id !== id);
}

function withoutCheck(
  checks: readonly StudyCheck[],
  { day, taskId }: StudyCheck,
): readonly StudyCheck[] {
  return checks.filter((check) => check.day !== day || check.taskId !== taskId);
}
