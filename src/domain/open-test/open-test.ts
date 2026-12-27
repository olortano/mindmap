import type { Locale } from '../tutor/words';

/** Nobody finishes a longer test. The next one goes on with the rest. */
export const MAX_QUESTIONS = 100;

export const VERDICTS = ['correct', 'partial', 'incorrect'] as const;
export type Verdict = (typeof VERDICTS)[number];

/** Holds its own texts, because the subject or the files it came from can change later. */
export interface OpenQuestion {
  /** The topic, term or section that it asks about. */
  readonly about: string;
  readonly text: string;
  /** What a good answer says. */
  readonly reference: string;
  /** Words that a good answer uses. May be empty. */
  readonly terms: readonly string[];
}

export type Grade =
  | {
      readonly by: 'model';
      /** An integer from 0 to 100. `verdictOf` follows from it, so the two never disagree. */
      readonly score: number;
      readonly right: readonly string[];
      readonly missing: readonly string[];
    }
  /** The student compared the answer with the reference. */
  | { readonly by: 'self'; readonly verdict: Verdict };

export interface OpenAnswer {
  readonly question: OpenQuestion;
  /** Empty when the student wanted to see the reference at once. Such an answer has no model grade. */
  readonly text: string;
  readonly grade: Grade;
}

/** A finished test. It never changes, so an import only adds the ones that are missing. */
export interface OpenTest {
  readonly id: string;
  readonly subjectId: string;
  /** The language of the questions. */
  readonly locale: Locale;
  /** Every new test is made by a model. Older versions of the app also made them on the device. */
  readonly madeBy: 'device' | 'model';
  /** Epoch milliseconds. */
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly answers: readonly OpenAnswer[];
}

export const CORRECT_FROM = 80;
export const PARTIAL_FROM = 40;

export function verdictOf(grade: Grade): Verdict {
  if (grade.by === 'self') return grade.verdict;
  if (grade.score >= CORRECT_FROM) return 'correct';
  return grade.score >= PARTIAL_FROM ? 'partial' : 'incorrect';
}
