import type { NewId } from '../domain/kb-intake/edit-intake';
import { editDraft, type IntakeDraft } from '../domain/kb-intake/intake-draft';
import { reviewIntake } from '../domain/kb-intake/review-intake';
import type { StudySetContent } from '../domain/kb-intake/study-set';
import { EMPTY_ORGANIZER } from '../domain/organizer/entry';
import { serializeSnapshot } from '../domain/snapshot/snapshot';
import { EMPTY_TUTOR } from '../domain/tutor/thread';
import type { LocalDatabase } from '../storage/database';
import { saveIntakeDraft } from '../storage/intake-draft';
import { saveStudySet } from '../storage/study-sets';
import { readSavedData, type SavedData } from './session';

export const newIntakeId: NewId = (kind) => `${kind}-${crypto.randomUUID().slice(0, 8)}`;

/** Every edit needs them, so that a new set cannot replace another subject. */
export function takenSubjectIds({ subjects }: Pick<SavedData, 'subjects'>): readonly string[] {
  return subjects.map(({ id }) => id);
}

export interface AppliedStudySet {
  /** Read again after the change, with the draft of now in it. */
  readonly saved: SavedData;
  readonly subjectId: string;
}

/**
 * Puts the set among the subjects, or replaces the version applied before it. Rejects when the draft
 * is not ready or the database refuses, and then the draft is as it was.
 */
export async function applyIntakeDraft(
  database: LocalDatabase,
  draft: IntakeDraft,
  takenSubjectIds: readonly string[],
  now: number,
): Promise<AppliedStudySet> {
  // An import may have brought a subject with this id since the last edit.
  const current = editDraft(draft, draft.content, takenSubjectIds, now);
  const { ready } = reviewIntake(current);
  if (ready === null) throw new RangeError('A study set with mistakes cannot be applied.');
  // The draft goes first. If the app closes in between, the next attempt still has the same id and
  // cannot leave a second set behind.
  await saveIntakeDraft(database, { ...current, appliedAt: now });
  try {
    await saveStudySet(database, { ...ready, appliedAt: now });
  } catch (error) {
    await saveIntakeDraft(database, draft);
    throw error;
  }
  return { saved: await readSavedData(database), subjectId: ready.subject.id };
}

export interface StudySetFile {
  readonly fileName: string;
  readonly text: string;
}

/**
 * One file with this study set and nothing else of the student. The Data screen imports it.
 * `updatedAt` is that of the draft, so a later version replaces an earlier one on the other computer.
 */
export function studySetFile(set: StudySetContent, updatedAt: number, now: number): StudySetFile {
  const text = serializeSnapshot({
    schemaVersion: 9,
    exportedAt: new Date(now).toISOString(),
    settings: {},
    subjects: [],
    progress: [],
    attempts: [],
    organizer: EMPTY_ORGANIZER,
    tutor: EMPTY_TUTOR,
    kbDrafts: [],
    studySets: [{ ...set, appliedAt: updatedAt }],
    topics: [],
    openTests: [],
  });
  return { fileName: `mindmap-${set.subject.id}.json`, text };
}
