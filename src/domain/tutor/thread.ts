import type { ProviderSettings } from './provider';

/** A typed question, or one of the buttons "Prościej", "Na przykładzie" and "Analogia". */
export const TUTOR_REQUESTS = ['question', 'simpler', 'example', 'analogy'] as const;
export type TutorRequest = (typeof TUTOR_REQUESTS)[number];

/** The text is empty exactly when a student pressed a button. */
export type TutorMessage =
  | {
      readonly role: 'student';
      readonly request: TutorRequest;
      readonly text: string;
      /** Epoch milliseconds, later than everything before it in the thread. */
      readonly sentAt: number;
    }
  | {
      readonly role: 'tutor';
      readonly request: null;
      readonly text: string;
      readonly sentAt: number;
    };

/** Asks which glossary term fits a definition. Holds ids, so it follows the language of the app. */
export interface QuizQuestion {
  readonly termId: string;
  /** From 2 to 4 glossary terms in the order shown, `termId` among them. */
  readonly optionIds: readonly string[];
  /** Null until answered. The first answer stays. */
  readonly chosenId: string | null;
}

export interface Quiz {
  /** Epoch milliseconds, later than everything before it in the thread. */
  readonly askedAt: number;
  readonly questions: readonly QuizQuestion[];
}

export interface PinnedTopic {
  readonly topicId: string;
  readonly pinnedAt: number;
}

/** Messages and quizzes are only ever added, each in order of time. The rest is worked out from them. */
export interface TutorThread {
  readonly id: string;
  readonly subjectId: string;
  readonly startedAt: number;
  /** Null until the model names a topic of the subject or the student picks one. */
  readonly topic: PinnedTopic | null;
  readonly messages: readonly TutorMessage[];
  readonly quizzes: readonly Quiz[];
}

/** One change of a thread. Each is saved with one SQL statement. */
export type TutorChange =
  | { readonly type: 'start-thread'; readonly thread: TutorThread }
  | { readonly type: 'add-message'; readonly threadId: string; readonly message: TutorMessage }
  | { readonly type: 'pin-topic'; readonly threadId: string; readonly topic: PinnedTopic }
  | { readonly type: 'start-quiz'; readonly threadId: string; readonly quiz: Quiz }
  | {
      readonly type: 'answer-quiz';
      readonly threadId: string;
      readonly askedAt: number;
      /** Position of the question in the quiz. */
      readonly position: number;
      readonly chosenId: string;
    };

export interface TutorData {
  readonly provider: ProviderSettings | null;
  readonly threads: readonly TutorThread[];
}

export const EMPTY_TUTOR: TutorData = { provider: null, threads: [] };
