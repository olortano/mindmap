import { useEffect, useReducer, useState } from 'react';
import type { Verdict } from '../domain/open-test/open-test';
import { isOnDevice, type ProviderSettings } from '../domain/tutor/provider';
import type { Locale } from '../i18n/translate';
import { getApiKey } from '../secrets/keychain';
import type { LocalDatabase } from '../storage/database';
import { saveOpenTest } from '../storage/open-tests';
import { type AppAction, type AppState, topicsOf } from './app-state';
import { useOnline } from './online';
import { createTestJobs } from './open-test-jobs';
import {
  canSave,
  finishedTest,
  NO_TEST,
  openQuestion,
  type TestAction,
  type TestProgress,
  type TestState,
  type TestStates,
  updateTests,
} from './open-test-state';
import {
  gradeWithModel,
  hasPastedKey,
  type ModelReplies,
  type QuestionsWanted,
  questionsFromDevice,
  questionsFromModel,
} from './open-test-work';

/** All of it is about the subject being learned. */
export interface OpenTestControls {
  readonly state: TestState;
  readonly provider: ProviderSettings | null;
  readonly isOnline: boolean;
  readonly start: (madeBy: 'device' | 'model') => void;
  /** Stops the request. What was typed stays. */
  readonly cancel: () => void;
  readonly write: (text: string) => void;
  readonly gradeWithModel: () => void;
  readonly compare: () => void;
  readonly judge: (verdict: Verdict) => void;
  readonly next: () => void;
  readonly finish: () => void;
  readonly quit: () => void;
}

const NO_TESTS: TestStates = new Map();
const ENVIRONMENT = { readKey: getApiKey, isOnline: () => navigator.onLine };

/** The I/O of the open-ended tests. It lives in `App`, so a test waits while other screens show. */
export function useOpenTests(
  state: AppState,
  locale: Locale,
  dispatch: (action: AppAction) => void,
): OpenTestControls {
  const ready = state.status === 'ready' ? state : null;
  const provider = ready?.session.saved.tutor.provider ?? null;
  const subject = ready?.learning?.subject ?? null;
  const isOnline = useOnline();
  const [states, act] = useReducer(updateTests, NO_TESTS);
  const current = (subject && states.get(subject.id)) ?? NO_TEST;
  const [jobs] = useState(createTestJobs);
  /** By the id of the subject, from tests that did not start. */
  const [savedReplies] = useState(() => new Map<string, ModelReplies>());

  const isShown = ready?.screen.name === 'open-test';
  const subjectId = subject?.id ?? null;
  useEffect(() => {
    if (!isShown || subjectId === null) return;
    return () => act({ subjectId, action: { type: 'leave' } });
  }, [isShown, subjectId]);

  function change(action: TestAction) {
    if (subject !== null) act({ subjectId: subject.id, action });
  }

  /** `started` shows at once what the job does. */
  function run(
    ifFailed: TestAction,
    work: (
      database: LocalDatabase,
      signal: AbortSignal,
      tell: (action: TestAction) => void,
    ) => Promise<TestAction>,
    started?: TestAction,
  ): void {
    if (ready === null || subject === null) return;
    const isStarted = jobs.start({
      subjectId: subject.id,
      ifFailed,
      work: (signal, tell) => work(ready.session.database, signal, tell),
      report: change,
    });
    if (isStarted && started !== undefined) change(started);
  }

  function stop() {
    if (subject !== null) jobs.stop(subject.id);
  }

  const canAsk = provider !== null && (isOnline || isOnDevice(provider));

  function start(madeBy: 'device' | 'model') {
    if (ready === null || subject === null || ready.screen.name !== 'open-test') return;
    if (current.status !== 'idle' || (madeBy === 'model' && !canAsk)) return;
    const { scopeId } = ready.screen;
    const { openTests } = ready.session.saved;
    const settings = madeBy === 'model' ? provider : null;
    run(
      { type: 'not-prepared', failure: 'unexpected' },
      async (database, signal, tell) => {
        const startedAt = Date.now();
        const wanted: QuestionsWanted = {
          database,
          subject,
          topics: topicsOf(ready),
          earlier: openTests.filter((test) => test.subjectId === subject.id),
          scopeId,
          locale,
          now: startedAt,
        };
        const replies: ModelReplies = savedReplies.get(subject.id) ?? new Map();
        savedReplies.set(subject.id, replies);
        const onProgress = (progress: TestProgress) => tell({ type: 'progress', progress });
        const outcome =
          settings === null
            ? await questionsFromDevice(wanted)
            : await questionsFromModel(
                wanted,
                { settings, signal, replies, onProgress },
                ENVIRONMENT,
              );
        if (!outcome.ok) return { type: 'not-prepared', failure: outcome.failure };
        if (!signal.aborted) savedReplies.delete(subject.id);
        const id = crypto.randomUUID();
        const questions = outcome.value;
        const run = { id, subjectId: subject.id, locale, madeBy, startedAt, questions };
        return { type: 'prepared', run };
      },
      { type: 'prepare', provider: settings },
    );
  }

  function grade() {
    if (current.status !== 'running' || provider === null || !canAsk) return;
    const { draft, locale: ofTest, step } = current.run;
    const question = openQuestion(current.run);
    if (step.name !== 'answering' || question === null || draft.trim() === '') return;
    run(
      { type: 'not-graded', failure: 'unexpected' },
      async (_database, signal) => {
        const outcome = await gradeWithModel(
          { question, text: draft, locale: ofTest },
          { settings: provider, signal },
          ENVIRONMENT,
        );
        return outcome.ok
          ? { type: 'graded', grade: outcome.value }
          : { type: 'not-graded', failure: outcome.failure };
      },
      { type: 'grade', provider },
    );
  }

  function compare() {
    if (current.status !== 'running' || current.run.step.name !== 'answering') return;
    const { draft } = current.run;
    run({ type: 'not-graded', failure: 'unexpected' }, async () =>
      (await hasPastedKey(provider, draft, getApiKey))
        ? { type: 'not-graded', failure: 'pasted-key' }
        : { type: 'compare', text: draft },
    );
  }

  function finish() {
    if (current.status !== 'running' || !canSave(current.run)) return;
    const test = finishedTest(current.run, Date.now());
    run(
      { type: 'not-saved' },
      async (database) => {
        const saved = await saveOpenTest(database, test);
        dispatch({ type: 'open-test-saved', test: saved });
        return { type: 'end' };
      },
      { type: 'save' },
    );
  }

  return {
    state: current,
    provider,
    isOnline,
    start,
    cancel: () => {
      if (current.status === 'preparing') {
        stop();
        change({ type: 'not-prepared', failure: null });
      } else if (current.status === 'running' && current.run.step.name === 'grading') {
        stop();
        change({ type: 'not-graded', failure: null });
      }
    },
    write: (text) => change({ type: 'write', text }),
    gradeWithModel: grade,
    compare,
    judge: (verdict) => change({ type: 'graded', grade: { by: 'self', verdict } }),
    next: () => change({ type: 'next' }),
    finish,
    quit: () => {
      if (current.status === 'running' && current.run.step.name === 'saving') return;
      stop();
      change({ type: 'end' });
      dispatch({ type: 'open-test-panel', panel: null });
    },
  };
}
