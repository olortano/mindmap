import type { LocalizedText, SourceRef, Subject } from '../knowledge/subject';

/** One question to answer from memory. */
export interface Flashcard {
  readonly id: string;
  readonly topicId: string;
  readonly question: LocalizedText;
  readonly answer: LocalizedText;
  readonly sourceRef: SourceRef;
}

/** A subject in the app. Those of mindmap-kb have no flashcards. */
export interface StudySubject extends Subject {
  readonly flashcards: readonly Flashcard[];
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
