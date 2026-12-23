import type { TestAction } from './open-test-state';

export interface TestJob {
  readonly subjectId: string;
  /** What happens when SQLite or the app fails. */
  readonly ifFailed: TestAction;
  readonly work: (signal: AbortSignal) => Promise<TestAction>;
  readonly report: (action: TestAction) => void;
}

export interface TestJobs {
  /** False while the subject has another job, which goes on. */
  readonly start: (job: TestJob) => boolean;
  /** Aborts the job. Whatever it still ends with is not reported. */
  readonly stop: (subjectId: string) => void;
}

/** One job at a time in a subject, also for a double click, which comes before any rendering. */
export function createTestJobs(): TestJobs {
  const running = new Map<string, AbortController>();
  return {
    start: ({ subjectId, ifFailed, work, report }) => {
      if (running.has(subjectId)) return false;
      const controller = new AbortController();
      running.set(subjectId, controller);
      void work(controller.signal)
        .catch((): TestAction => {
          // The error can quote the material or the answer, so the log gets none of it.
          console.error('An open-ended test stopped');
          return ifFailed;
        })
        .then((action) => {
          if (controller.signal.aborted) return;
          running.delete(subjectId);
          report(action);
        });
      return true;
    },
    stop: (subjectId) => {
      running.get(subjectId)?.abort();
      running.delete(subjectId);
    },
  };
}
