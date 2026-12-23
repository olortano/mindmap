import { describe, expect, it } from 'vitest';
import type { Grade } from '../domain/open-test/open-test';
import type { ProviderSettings } from '../domain/tutor/provider';
import { openTestId, sampleQuestion } from '../testing/sample-open-tests';
import {
  canSave,
  finishedTest,
  type NewRun,
  NO_TEST,
  openQuestion,
  positionOf,
  type TestAction,
  type TestRun,
  type TestState,
  updateTest,
  updateTests,
} from './open-test-state';

const OPENAI: ProviderSettings = { provider: 'openai', model: 'some-model', baseUrl: null };
const questions = [sampleQuestion({ about: 'Droga' }), sampleQuestion({ about: 'Czas' })];
const fresh: NewRun = {
  id: openTestId(1),
  subjectId: 'physics',
  locale: 'pl',
  madeBy: 'device',
  startedAt: 100,
  questions,
};
const byModel: Grade = { by: 'model', score: 72, right: ['Droga.'], missing: [] };
const bySelf: Grade = { by: 'self', verdict: 'partial' };

const write = (text: string): TestAction => ({ type: 'write', text });
const grade: TestAction = { type: 'grade', provider: OPENAI };
const compare: TestAction = { type: 'compare', text: 'Droga.' };
const graded = (given: Grade): TestAction => ({ type: 'graded', grade: given });
const save: TestAction = { type: 'save' };
const next: TestAction = { type: 'next' };

const start: readonly TestAction[] = [
  { type: 'prepare', provider: null },
  { type: 'prepared', run: fresh },
];
const reach = (...actions: readonly TestAction[]) => actions.reduce(updateTest, NO_TEST);
const begun = (...actions: readonly TestAction[]) => reach(...start, ...actions);

function runOf(state: TestState): TestRun {
  if (state.status !== 'running') throw new Error('expected a running test');
  return state.run;
}

it('goes through every question to a finished test', () => {
  const first = runOf(begun(write(' Droga. '), grade, graded(byModel)));
  expect(first.step).toEqual({ name: 'graded' });
  expect([positionOf(first), openQuestion(first)]).toEqual([1, null]);
  expect(canSave(first)).toBe(false);

  const second = begun(write('Droga.'), grade, graded(byModel), next);
  expect(runOf(second)).toMatchObject({ draft: '', step: { name: 'answering', failure: null } });
  expect([positionOf(runOf(second)), openQuestion(runOf(second))?.about]).toEqual([2, 'Czas']);

  const done = updateTest(
    updateTest(second, { type: 'compare', text: '' }),
    graded({ by: 'self', verdict: 'incorrect' }),
  );
  expect(canSave(runOf(done))).toBe(true);
  expect(updateTest(done, next)).toBe(done);
  expect(finishedTest(runOf(done), 500)).toEqual({
    id: fresh.id,
    subjectId: 'physics',
    locale: 'pl',
    madeBy: 'device',
    startedAt: 100,
    finishedAt: 500,
    answers: [
      { question: questions[0], text: 'Droga.', grade: byModel },
      { question: questions[1], text: '', grade: { by: 'self', verdict: 'incorrect' } },
    ],
  });
  expect(updateTest(done, { type: 'end' })).toBe(NO_TEST);
});

it('never finishes before it started, even when the clock was set back', () => {
  expect(finishedTest(runOf(begun()), 40).finishedAt).toBe(100);
});

it('says why it did not start, until the student leaves or starts again', () => {
  const failed = reach(
    { type: 'prepare', provider: OPENAI },
    { type: 'not-prepared', failure: 'timeout' },
  );
  expect(failed).toEqual({ status: 'idle', failure: 'timeout' });
  expect(updateTest(failed, { type: 'leave' })).toBe(NO_TEST);
  expect(updateTest(failed, { type: 'prepare', provider: null })).toEqual({
    status: 'preparing',
    provider: null,
    progress: null,
  });
  const running = begun(write('Droga.'));
  expect(updateTest(running, { type: 'leave' })).toBe(running);
});

it('counts the requests while it is prepared, and ignores a late report', () => {
  const report: TestAction = { type: 'progress', progress: { finished: 1, total: 5 } };
  const preparing = reach({ type: 'prepare', provider: OPENAI }, report);
  expect(preparing).toEqual({
    status: 'preparing',
    provider: OPENAI,
    progress: { finished: 1, total: 5 },
  });
  const cancelled = updateTest(preparing, { type: 'not-prepared', failure: null });
  expect(updateTest(cancelled, report)).toBe(cancelled);
  const running = begun();
  expect(updateTest(running, report)).toBe(running);
});

describe('an answer', () => {
  it('stays when a model could not grade it or was stopped', () => {
    for (const failure of ['timeout', 'pasted-key', null] as const) {
      const run = runOf(begun(write('Droga.'), grade, { type: 'not-graded', failure }));
      expect(run).toMatchObject({ draft: 'Droga.', step: { name: 'answering', failure } });
      expect(run.answers).toEqual([]);
    }
  });

  it('drops an old failure once the student writes on', () => {
    const run = runOf(begun(grade, { type: 'not-graded', failure: 'timeout' }, write('Czas.')));
    expect(run.step).toEqual({ name: 'answering', failure: null });
  });

  it('is not graded by a model while it is blank, and does not change while one grades it', () => {
    const blank = begun(write(' \n'));
    expect(updateTest(blank, grade)).toBe(blank);
    const waiting = begun(write('Droga.'), grade);
    expect(updateTest(waiting, write('Inna.'))).toBe(waiting);
  });

  it('is compared as it was checked for a key', () => {
    expect(runOf(begun(write('Droga. I jeszcze coś'), compare)).draft).toBe('Droga.');
  });

  it('takes a grade only from the one who was asked, and only once', () => {
    const waiting = begun(write('Droga.'), grade);
    expect(updateTest(waiting, graded(bySelf))).toBe(waiting);
    const comparing = begun(write('Droga.'), compare);
    expect(updateTest(comparing, graded(byModel))).toBe(comparing);
    const done = updateTest(comparing, graded(bySelf));
    expect(updateTest(done, graded(bySelf))).toBe(done);
    expect(runOf(done).answers).toHaveLength(1);
  });
});

it('keeps the answers when they could not be saved, and can try again', () => {
  const compared = [compare, graded(bySelf)];
  const failed = begun(...compared, next, ...compared, save, { type: 'not-saved' });
  expect(runOf(failed).step).toEqual({ name: 'not-saved' });
  expect(runOf(failed).answers).toHaveLength(2);
  expect(canSave(runOf(failed))).toBe(true);
  expect(runOf(updateTest(failed, save)).step).toEqual({ name: 'saving' });
  const early = begun(...compared);
  expect(updateTest(early, save)).toBe(early);
});

it('keeps one test for each subject', () => {
  const both = start.reduce(
    (states, action) => updateTests(states, { subjectId: 'physics', action }),
    updateTests(new Map(), { subjectId: 'law', action: { type: 'prepare', provider: OPENAI } }),
  );
  expect(both.get('law')).toEqual({
    status: 'preparing',
    provider: OPENAI,
    progress: null,
  });
  expect(both.get('physics')?.status).toBe('running');
  expect(updateTests(both, { subjectId: 'art', action: { type: 'leave' } })).toBe(both);
});
