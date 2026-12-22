import { describe, expect, it } from 'vitest';
import type { FinishedChunk } from '../domain/kb-intake/build-study-set';
import type { SourceDocument } from '../domain/kb-intake/source-document';
import { draftOf } from '../testing/sample-intake-draft';
import { appealReply } from '../testing/sample-study-set';
import {
  currentStep,
  type IntakeWork,
  type IntakeWorkAction,
  isResting,
  NO_WORK,
  reusable,
  updateWork,
} from './intake-run';

const document: SourceDocument = {
  name: 'lecture.pdf',
  format: 'pdf',
  pages: [{ number: 1, text: 'material' }],
};
const other: SourceDocument = { ...document, name: 'other.pdf' };
const chunk = { text: 'material', firstPage: 1, lastPage: 1 };
const done: FinishedChunk[] = [{ chunk, content: appealReply, copied: [] }];
const draft = draftOf(appealReply);
const failure = { status: 'ai', code: 'timeout', httpStatus: null, done } as const;

const run = (actions: readonly IntakeWorkAction[], from: IntakeWork = NO_WORK) =>
  actions.reduce(updateWork, from);
const read = (result: SourceDocument): IntakeWorkAction => ({
  type: 'read-ended',
  result: { ok: true, document: result },
});
const provider = { provider: 'openai', model: 'm', baseUrl: null } as const;
const start: IntakeWorkAction = { type: 'start', provider, done: [], total: 3 };
const arrive: IntakeWorkAction = { type: 'arrive', draft, done };

describe('reading material', () => {
  it('goes back to what was there when the dialog is closed or the file refused', () => {
    const ready = run([read(document)]);
    const closed = run([{ type: 'read' }, { type: 'read-ended', result: null }], ready);
    expect(closed.run).toBe(ready.run);
    const refusal = { code: 'scanned', limit: null } as const;
    const refused = run(
      [{ type: 'read' }, { type: 'read-ended', result: { ok: false, failure: refusal } }],
      ready,
    );
    expect(refused).toEqual({ ...NO_WORK, run: ready.run, refusal });
    expect(run([read(other)], refused).refusal).toBeNull();
  });

  it('takes no other file while the model works or its notes wait', () => {
    const working = run([read(document), start]);
    expect(isResting(working.run)).toBe(false);
    expect(run([{ type: 'read' }, read(other)], working)).toBe(working);
    const waiting = run([arrive], working);
    expect(run([read(other)], waiting)).toBe(waiting);
  });
});

describe('a pasted transcript', () => {
  const write: IntakeWorkAction = { type: 'write-transcript', text: 'Dzień dobry.' };
  const use: IntakeWorkAction = { type: 'use-transcript', result: { ok: true, document: other } };

  it('takes the place of the material and leaves the field', () => {
    const used = run([read(document), write, use]);
    expect(used).toEqual({ ...NO_WORK, run: { step: 'ready', document: other, done: [] } });
  });

  it('stays in the field while something else is being read or prepared', () => {
    const busy: IntakeWorkAction[][] = [[{ type: 'read' }], [start], [start, arrive]];
    for (const actions of busy) {
      const waiting = run([read(document), write, ...actions]);
      expect(run([use], waiting)).toBe(waiting);
      expect(waiting.transcript).toBe('Dzień dobry.');
    }
    const later = run(
      [write, start, { type: 'stop', failure, done }, write],
      run([read(document)]),
    );
    expect(run([use], later)).toMatchObject({ run: { document: other }, transcript: '' });
  });

  it('stays in the field when it is refused, until the student drops it', () => {
    const refusal = { code: 'no-text', limit: null } as const;
    const refused = run([
      write,
      { type: 'use-transcript', result: { ok: false, failure: refusal } },
    ]);
    expect(refused).toMatchObject({ refusal, transcript: 'Dzień dobry.' });
    expect(run([{ type: 'drop-transcript' }], refused)).toEqual(NO_WORK);
  });

  it('does not end the reading of a file when it is dropped', () => {
    const reading = run([write, { type: 'read' }, { type: 'drop-transcript' }]);
    expect(reading).toMatchObject({ run: { step: 'reading' }, transcript: '' });
  });
});

describe('preparing notes', () => {
  it('counts the parts and keeps the finished ones after a stop', () => {
    const working = run([read(document), start, { type: 'progress', finished: 1, total: 3 }]);
    expect(working.run).toMatchObject({ step: 'distilling', finished: 1, total: 3 });
    const stopped = run([{ type: 'stop', failure, done }], working);
    expect(stopped.run).toMatchObject({ step: 'stopped', failure, done, document });
    expect(reusable(stopped.run, [chunk, { ...chunk, text: 'more' }])).toBe(done);
    expect(reusable(stopped.run, [{ ...chunk, text: 'cut differently' }])).toEqual([]);
  });

  it('ignores a late report of a run that has ended', () => {
    const finished = run([read(document), start, { type: 'replaced', by: 'notes' }]);
    expect(finished.run.step).toBe('finished');
    const late: IntakeWorkAction[] = [
      { type: 'progress', finished: 2, total: 3 },
      { type: 'stop', failure, done },
      arrive,
    ];
    expect(run(late, finished)).toBe(finished);
  });

  it('keeps finished parts when the student keeps the set instead of the new notes', () => {
    const kept = run([read(document), start, arrive, { type: 'keep' }]);
    expect(kept.run).toEqual({ step: 'ready', document, done });
  });

  it('withdraws a question without dropping notes that wait', () => {
    const waiting = run([read(document), start, arrive, { type: 'ask', question: 'blank' }]);
    const kept = run([{ type: 'keep' }], waiting);
    expect(kept).toMatchObject({ run: { step: 'arrived' }, question: null });
  });

  it('starts nothing without material', () => {
    expect(run([start])).toBe(NO_WORK);
  });
});

it('writing by hand keeps the material for later', () => {
  const blank = run([read(document), { type: 'ask', question: 'blank' }]);
  const refusal = { code: 'no-text', limit: null } as const;
  expect(run([{ type: 'replaced', by: 'blank' }], { ...blank, refusal })).toMatchObject({
    run: { step: 'ready' },
    refusal: null,
    question: null,
  });
});

it('shows the step that the student is at', () => {
  const ready = run([read(document)]).run;
  const working = run([read(document), start]).run;
  expect(currentStep(NO_WORK.run, false, false)).toBe(1);
  expect(currentStep(ready, false, false)).toBe(2);
  expect(currentStep(working, true, false)).toBe(2);
  expect(currentStep(ready, true, false)).toBe(3);
  expect(currentStep(NO_WORK.run, true, true)).toBe(4);
});
