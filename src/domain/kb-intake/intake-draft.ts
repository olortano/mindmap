import { list, nullable, object, optional, string } from '../decoding/decoder';
import {
  type Unfinished,
  unfinishedExercise,
  unfinishedSource,
  unfinishedTerm,
  unfinishedText,
  unfinishedTopic,
} from '../kb-contrib/draft';
import type { JsonString } from '../kb-contrib/json';
import type { MindMapNode, Subject } from '../knowledge/subject';
import { timestamp } from '../snapshot/fields';
import { freeSubjectId } from './slug';
import type { Flashcard, StudySetContent } from './study-set';

/** Texts may be blank and numbers null. */
export type UnfinishedSet = Unfinished<StudySetContent>;

/** The study set that the student is working on. */
export interface IntakeDraft {
  readonly content: UnfinishedSet;
  /** Every passage that the model copied, also those that the student has rewritten since. */
  readonly copied: readonly string[];
  /** Epoch milliseconds. Null before the set was applied for the first time. */
  readonly appliedAt: number | null;
  /** Epoch milliseconds. No two versions share it. */
  readonly updatedAt: number;
}

export function newDraft(
  content: UnfinishedSet,
  copied: readonly JsonString[],
  now: number,
): IntakeDraft {
  return {
    content,
    copied: [...new Set(copied.map(({ text }) => text))],
    appliedAt: null,
    updatedAt: now,
  };
}

/**
 * Takes over a change. The subject id follows the title until the set is applied, and stays from
 * then on, because progress is saved by it. `takenSubjectIds` are those of all subjects in the app.
 */
export function editDraft(
  draft: IntakeDraft,
  content: UnfinishedSet,
  takenSubjectIds: readonly string[],
  now: number,
): IntakeDraft {
  const { subject } = content;
  const id = draft.appliedAt === null ? freeSubjectId(subject.title, takenSubjectIds) : subject.id;
  if (content === draft.content && id === subject.id) return draft;
  return {
    ...draft,
    content: { ...content, subject: { ...subject, id } },
    updatedAt: Math.max(now, draft.updatedAt + 1),
  };
}

const text = string();

// Only the shape is checked here. `reviewIntake` says what is missing or wrong.
export const intakeDraft = object<IntakeDraft>({
  content: object<UnfinishedSet>({
    subject: object<Unfinished<Subject>>({
      id: text,
      title: unfinishedText,
      description: unfinishedText,
      mindMap: object<Subject['mindMap']>({
        nodes: list(
          object<MindMapNode>({
            id: text,
            label: unfinishedText,
            parentId: nullable(text),
            topicId: optional(text),
          }),
        ),
      }),
      topics: list(unfinishedTopic),
      glossary: list(unfinishedTerm),
      exercises: list(unfinishedExercise),
    }),
    flashcards: list(
      object<Flashcard>({
        id: text,
        topicId: text,
        question: unfinishedText,
        answer: unfinishedText,
        sourceRef: unfinishedSource,
      }),
    ),
  }),
  copied: list(text),
  appliedAt: nullable(timestamp),
  updatedAt: timestamp,
});
