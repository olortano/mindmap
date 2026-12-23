import type { AiFailureCode } from '../ai/ask-model';
import type { Grade, OpenAnswer, OpenQuestion, OpenTest } from '../domain/open-test/open-test';
import type { ProviderSettings } from '../domain/tutor/provider';

export type TestFailure =
  AiFailureCode | 'unusable-reply' | 'nothing-to-ask' | 'pasted-key' | 'unexpected';

export type TestStep =
  | { readonly name: 'answering'; readonly failure: TestFailure | null }
  /** Who gets the answer, also when the student chooses another provider meanwhile. */
  | { readonly name: 'grading'; readonly provider: ProviderSettings }
  | { readonly name: 'comparing' }
  /** The last one of `answers` is on the screen. The same goes for the steps below. */
  | { readonly name: 'graded' }
  | { readonly name: 'saving' }
  | { readonly name: 'not-saved' };

export interface NewRun
  extends Pick<OpenTest, 'id' | 'subjectId' | 'locale' | 'madeBy' | 'startedAt'> {
  /** At least one. */
  readonly questions: readonly OpenQuestion[];
}

export interface TestRun extends NewRun {
  /** The graded ones. Which question is open follows from their number and the step. */
  readonly answers: readonly OpenAnswer[];
  readonly draft: string;
  readonly step: TestStep;
}

/** Requests to a model for the questions of one test. */
export interface TestProgress {
  readonly finished: number;
  readonly total: number;
}

export type TestState =
  /** `failure` is why the last test did not start. */
  | { readonly status: 'idle'; readonly failure: TestFailure | null }
  | {
      readonly status: 'preparing';
      /** Null writes the questions on the device. */
      readonly provider: ProviderSettings | null;
      /** Null until the first request to a model. */
      readonly progress: TestProgress | null;
    }
  | { readonly status: 'running'; readonly run: TestRun };

/** By the id of the subject, so that a test waits while the student works on another one. */
export type TestStates = ReadonlyMap<string, TestState>;

export type TestAction =
  | { readonly type: 'prepare'; readonly provider: ProviderSettings | null }
  | { readonly type: 'progress'; readonly progress: TestProgress }
  /** Null when the student cancelled it. The same goes for `not-graded`. */
  | { readonly type: 'not-prepared'; readonly failure: TestFailure | null }
  | { readonly type: 'prepared'; readonly run: NewRun }
  | { readonly type: 'write'; readonly text: string }
  | { readonly type: 'grade'; readonly provider: ProviderSettings }
  | { readonly type: 'not-graded'; readonly failure: TestFailure | null }
  /** The text that was checked for an API key, whatever was typed since. */
  | { readonly type: 'compare'; readonly text: string }
  | { readonly type: 'graded'; readonly grade: Grade }
  | { readonly type: 'next' }
  | { readonly type: 'save' }
  | { readonly type: 'not-saved' }
  /** Saved, or given up. */
  | { readonly type: 'end' }
  /** The student left the screen, so a failure to start is old news. */
  | { readonly type: 'leave' };

export const NO_TEST: TestState = { status: 'idle', failure: null };

export function updateTests(
  states: TestStates,
  { subjectId, action }: { readonly subjectId: string; readonly action: TestAction },
): TestStates {
  const before = states.get(subjectId) ?? NO_TEST;
  const after = updateTest(before, action);
  return after === before ? states : new Map(states).set(subjectId, after);
}

export function updateTest(state: TestState, action: TestAction): TestState {
  switch (action.type) {
    case 'prepare':
      return state.status === 'idle'
        ? { status: 'preparing', provider: action.provider, progress: null }
        : state;
    case 'progress':
      return state.status === 'preparing' ? { ...state, progress: action.progress } : state;
    case 'not-prepared':
      return state.status === 'preparing' ? { status: 'idle', failure: action.failure } : state;
    case 'prepared': {
      if (state.status !== 'preparing') return state;
      const step: TestStep = { name: 'answering', failure: null };
      return { status: 'running', run: { ...action.run, answers: [], draft: '', step } };
    }
    case 'end':
      return NO_TEST;
    case 'leave':
      return state.status === 'idle' && state.failure !== null ? NO_TEST : state;
    default: {
      if (state.status !== 'running') return state;
      const run = updateRun(state.run, action);
      return run === state.run ? state : { status: 'running', run };
    }
  }
}

type RunAction = Exclude<
  TestAction,
  { type: 'prepare' | 'progress' | 'not-prepared' | 'prepared' | 'end' | 'leave' }
>;

function updateRun(run: TestRun, action: RunAction): TestRun {
  const { step } = run;
  const to = (next: TestStep): TestRun => ({ ...run, step: next });
  switch (action.type) {
    case 'write':
      if (step.name !== 'answering') return run;
      return { ...run, draft: action.text, step: { name: 'answering', failure: null } };
    case 'grade':
      return step.name === 'answering' && run.draft.trim() !== ''
        ? to({ name: 'grading', provider: action.provider })
        : run;
    case 'not-graded':
      return step.name === 'answering' || step.name === 'grading'
        ? to({ name: 'answering', failure: action.failure })
        : run;
    case 'compare':
      if (step.name !== 'answering') return run;
      return { ...run, draft: action.text, step: { name: 'comparing' } };
    case 'graded': {
      const isExpected = step.name === (action.grade.by === 'model' ? 'grading' : 'comparing');
      const question = openQuestion(run);
      if (!isExpected || question === null) return run;
      const answer = { question, text: run.draft.trim(), grade: action.grade };
      return { ...run, answers: [...run.answers, answer], step: { name: 'graded' } };
    }
    case 'next':
      if (step.name !== 'graded' || isFullyGraded(run)) return run;
      return { ...run, draft: '', step: { name: 'answering', failure: null } };
    case 'save':
      return canSave(run) ? to({ name: 'saving' }) : run;
    case 'not-saved':
      return step.name === 'saving' ? to({ name: 'not-saved' }) : run;
  }
}

/** The one to answer, or null while a graded answer is on the screen. */
export function openQuestion({ questions, answers, step }: TestRun): OpenQuestion | null {
  switch (step.name) {
    case 'answering':
    case 'grading':
    case 'comparing':
      return questions[answers.length] ?? null;
    default:
      return null;
  }
}

/** From 1. */
export function positionOf(run: TestRun): number {
  return run.answers.length + (openQuestion(run) === null ? 0 : 1);
}

export function isFullyGraded({ questions, answers }: TestRun): boolean {
  return answers.length === questions.length;
}

export function canSave(run: TestRun): boolean {
  return isFullyGraded(run) && (run.step.name === 'graded' || run.step.name === 'not-saved');
}

/** The clock of the computer may have been set back since the start. */
export function finishedTest(run: TestRun, now: number): OpenTest {
  const { id, subjectId, locale, madeBy, startedAt, answers } = run;
  return {
    id,
    subjectId,
    locale,
    madeBy,
    startedAt,
    finishedAt: Math.max(now, startedAt),
    answers,
  };
}
