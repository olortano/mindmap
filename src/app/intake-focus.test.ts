import { expect, it } from 'vitest';
import { focusAfter, type IntakeMoment } from './intake-focus';

const calm: IntakeMoment = { run: 'idle', question: null, delivery: 'idle', generation: 0 };
const after = (from: Partial<IntakeMoment>, to: Partial<IntakeMoment>) =>
  focusAfter({ ...calm, ...from }, { ...calm, ...from, ...to });

it('moves nothing while nothing changes', () => {
  expect(after({}, {})).toBeNull();
  expect(after({ run: 'distilling' }, { run: 'distilling' })).toBeNull();
});

it('takes the student to a question and to the note about a public pull request', () => {
  expect(after({}, { question: 'notes' })).toEqual({
    selectors: ['[data-question]'],
    isAsked: true,
  });
  expect(after({}, { delivery: 'confirming' })).toMatchObject({ isAsked: true });
});

it('opens the first field of a set that the student writes by hand', () => {
  expect(after({ question: 'blank' }, { question: null, generation: 1 })).toEqual({
    selectors: ['[data-field="title.pl"]'],
    isAsked: true,
  });
});

it('never pulls the student away from typing when something ends by itself', () => {
  const moves = [
    after({ run: 'distilling' }, { run: 'finished', generation: 1 }),
    after({ run: 'distilling' }, { run: 'stopped' }),
    after({ run: 'distilling' }, { run: 'arrived' }),
    after({ delivery: 'sending' }, { delivery: 'sent' }),
    after({ delivery: 'waiting-for-approval' }, { delivery: 'failed' }),
  ];
  for (const move of moves) expect(move).toMatchObject({ isAsked: false });
});

it('brings a lost focus back to the next useful control', () => {
  expect(after({ question: 'blank' }, { question: null })?.selectors[0]).toContain('start-blank');
  expect(after({ question: 'notes' }, { question: null })?.selectors[0]).toContain('prepare-notes');
  expect(after({ run: 'distilling' }, { run: 'stopped' })?.selectors[0]).toContain('prepare-notes');
  expect(after({ delivery: 'sending' }, { delivery: 'idle' })?.selectors[0]).toContain(
    'open-pull-request',
  );
});
