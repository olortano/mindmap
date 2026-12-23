import { expect, it } from 'vitest';
import type { OpenTestPanel } from './app-state';
import { focusAfter, type TestMoment, type TestView, testMoment } from './open-test-focus';
import { NO_TEST, type TestState } from './open-test-state';

const at = (view: TestView, change: Partial<TestMoment> = {}): TestMoment => ({
  view,
  panel: null,
  preparing: null,
  ...change,
});
const test: OpenTestPanel = { type: 'test', id: 'a' };
const quit: OpenTestPanel = { type: 'quit' };
const target = (before: TestMoment, after: TestMoment) => focusAfter(before, after)?.selectors[0];

it('goes from the start to Cancel, and then to the question or back to the button', () => {
  const byModel = at('preparing', { preparing: 'model' });
  expect(target(at('setup'), byModel)).toBe('[data-action="cancel-test-request"]');
  expect(target(byModel, at('answering'))).toBe('[data-test-heading="question"]');
  expect(target(byModel, at('setup'))).toBe('[data-action="start-model-test"]');
  const byDevice = at('preparing', { preparing: 'device' });
  expect(target(byDevice, at('setup'))).toBe('[data-action="start-device-test"]');
});

it('goes to the feedback after grading, and to the next question after that', () => {
  expect(target(at('answering'), at('grading'))).toBe('[data-action="cancel-test-request"]');
  expect(target(at('grading'), at('answering'))).toBe('[data-action="grade-with-model"]');
  for (const before of ['grading', 'comparing'] as const) {
    expect(target(at(before), at('graded'))).toBe('[data-test-heading="feedback"]');
  }
  expect(target(at('answering'), at('comparing'))).toBe('[data-test-heading="feedback"]');
  expect(target(at('graded'), at('answering'))).toBe('[data-test-heading="question"]');
  expect(focusAfter(at('graded'), at('saving'))).toBeNull();
  expect(focusAfter(at('answering'), at('answering'))).toBeNull();
});

it('moves onto the question about leaving, and back to the button that asked it', () => {
  const asking = at('answering', { panel: quit });
  expect(focusAfter(at('answering'), asking)).toEqual({
    selectors: ['[data-topic-panel]'],
    isAsked: true,
  });
  expect(focusAfter(asking, { ...asking, panel: { ...quit } })).toBeNull();
  expect(target(asking, at('answering'))).toBe('[data-action="quit-test"]');
  expect(focusAfter(asking, at('setup'))?.selectors).toContain('[data-test-heading="setup"]');
});

it('opens an earlier test at its heading, and goes back to its row', () => {
  const reading = at('review', { panel: test });
  expect(focusAfter(at('setup'), reading)).toEqual({
    selectors: ['[data-test-heading="review"]'],
    isAsked: true,
  });
  // Saving ends on its own, so it takes the focus from nobody.
  expect(focusAfter(at('saving'), reading)?.isAsked).toBe(false);
  expect(target(reading, at('setup'))).toBe('[data-test-row="a"]');
});

it('shows a panel only when there is something in it', () => {
  const preparing: TestState = { status: 'preparing', provider: null, progress: null };
  expect(testMoment(NO_TEST, quit, false)).toEqual(at('setup'));
  expect(testMoment(NO_TEST, test, false)).toEqual(at('setup'));
  expect(testMoment(NO_TEST, test, true)).toEqual(at('review', { panel: test }));
  expect(testMoment(preparing, null, false)).toEqual(at('preparing', { preparing: 'device' }));
});
