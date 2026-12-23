import { afterEach, expect, it, vi } from 'vitest';
import { recordConsole } from '../testing/github-harness';
import { createTestJobs } from './open-test-jobs';
import type { TestAction } from './open-test-state';

const FAILED: TestAction = { type: 'not-prepared', failure: 'unexpected' };
const DONE: TestAction = { type: 'end' };

afterEach(() => vi.restoreAllMocks());

function pending() {
  let resolve: (action: TestAction) => void = () => undefined;
  const promise = new Promise<TestAction>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness() {
  const jobs = createTestJobs();
  const reported: TestAction[] = [];
  const start = (work: (signal: AbortSignal) => Promise<TestAction>, subjectId = 'physics') =>
    jobs.start({ subjectId, ifFailed: FAILED, work, report: (action) => reported.push(action) });
  return { jobs, reported, start };
}

it('does one job at a time in a subject', async () => {
  const { reported, start } = harness();
  const work = vi.fn(async () => DONE);
  expect([start(work), start(work), start(work, 'law')]).toEqual([true, false, true]);
  expect(work).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => expect(reported).toEqual([DONE, DONE]));
  expect(start(work)).toBe(true);
});

it('reports nothing from a job that was stopped, also when another took its place', async () => {
  const { jobs, reported, start } = harness();
  const first = pending();
  let signal: AbortSignal | undefined;
  start((given) => {
    signal = given;
    return first.promise;
  });
  jobs.stop('physics');
  expect(signal?.aborted).toBe(true);
  const second = pending();
  expect(start(() => second.promise)).toBe(true);
  first.resolve(FAILED);
  await first.promise;
  expect(start(async () => DONE)).toBe(false);
  second.resolve(DONE);
  await vi.waitFor(() => expect(reported).toEqual([DONE]));
});

it('says that a job broke, and prints nothing of the error', async () => {
  const printed = recordConsole();
  const { reported, start } = harness();
  start(async () => {
    throw new Error('Moja tajna odpowiedź');
  });
  await vi.waitFor(() => expect(reported).toEqual([FAILED]));
  expect(printed.join()).not.toContain('tajna');
});
