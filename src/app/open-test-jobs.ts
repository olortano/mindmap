import type { TestAction } from './open-test-state';

export interface TestJob {
  readonly subjectId: string;
  readonly ifFailed: TestAction;
  /** `tell` reports what happens before the end. */
  readonly work: (signal: AbortSignal, tell: (action: TestAction) => void) => Promise<TestAction>;
  readonly report: (action: TestAction) => void;
}

export interface TestJobs {
  /** False while the subject has another job, which goes on. */
  readonly start: (job: TestJob) => boolean;
  /** Aborts the job. Whatever it still tells or ends with is not reported. */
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
      const tell = (action: TestAction) => {
        if (!controller.signal.aborted) report(action);
      };
      void work(controller.signal, tell)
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
