import type { LocalizedText, SourceRef, Subject } from '../knowledge/subject';

/** One question to answer from memory. */
export interface Flashcard {
  readonly id: string;
  readonly topicId: string;
  readonly question: LocalizedText;
  readonly answer: LocalizedText;
  readonly sourceRef: SourceRef;
}

/** Everything made from course material: a subject like those of mindmap-kb, and its flashcards. */
export interface StudySetContent {
  readonly subject: Subject;
  readonly flashcards: readonly Flashcard[];
}

/** A study set that the student accepted. */
export interface StudySet extends StudySetContent {
  /** Epoch milliseconds. */
  readonly appliedAt: number;
}
