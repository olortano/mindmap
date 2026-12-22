import { buildStudySet } from '../domain/kb-intake/build-study-set';
import type { NewId } from '../domain/kb-intake/edit-intake';
import { type IntakeDraft, newDraft } from '../domain/kb-intake/intake-draft';
import type { ChunkContent } from '../domain/kb-intake/reply';
import type { StudySetContent } from '../domain/kb-intake/study-set';

/** Counts up, so a test can name what it added: topic-1, flashcard-2. */
export function countingIds(): NewId {
  let count = 0;
  return (kind) => {
    count += 1;
    return `${kind}-${count}`;
  };
}

/** What the student sees after a model has read one chunk of material. */
export function draftOf(reply: ChunkContent, now = 1_767_225_600_000): IntakeDraft {
  return newDraft(finishedSet(reply), [], now);
}

export function finishedSet(reply: ChunkContent): StudySetContent {
  const chunk = { text: 'material', firstPage: 1, lastPage: 2 };
  return buildStudySet([{ chunk, content: reply, copied: [] }], []);
}
