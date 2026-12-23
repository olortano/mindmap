import type { OpenTestPanel } from './app-state';
import type { FocusMove } from './intake-focus';
import type { TestState, TestStep } from './open-test-state';

/** What the screen shows. The end-to-end check reads the same names. */
export type TestView = 'setup' | 'preparing' | 'review' | TestStep['name'];

/** What decides which controls are on the screen. */
export interface TestMoment {
  readonly view: TestView;
  readonly panel: OpenTestPanel | null;
  /** Who is writing the questions. Null while nobody is. */
  readonly preparing: 'device' | 'model' | null;
}

/** A panel about a test that is not there counts as closed. */
export function testMoment(
  state: TestState,
  panel: OpenTestPanel | null,
  hasTest: boolean,
): TestMoment {
  const isOpen = panel?.type === 'test' ? hasTest : state.status === 'running';
  const shown = isOpen ? panel : null;
  const preparing =
    state.status !== 'preparing' ? null : state.provider === null ? 'device' : 'model';
  if (shown?.type === 'test') return { view: 'review', panel: shown, preparing };
  switch (state.status) {
    case 'idle':
      return { view: 'setup', panel: shown, preparing };
    case 'preparing':
      return { view: 'preparing', panel: shown, preparing };
    case 'running':
      return { view: state.run.step.name, panel: shown, preparing };
  }
}

const action = (name: string) => `[data-action="${name}"]`;
const heading = (name: 'setup' | 'question' | 'feedback' | 'review') =>
  `[data-test-heading="${name}"]`;

export function focusAfter(before: TestMoment, after: TestMoment): FocusMove | null {
  const back = (...selectors: string[]): FocusMove => ({ selectors, isAsked: false });
  if (after.panel !== null) {
    if (JSON.stringify(after.panel) === JSON.stringify(before.panel)) return null;
    if (after.panel.type === 'quit') return { selectors: ['[data-topic-panel]'], isAsked: true };
    // A test that was just saved opens by itself, and the student may be writing to the Professor.
    return { selectors: [heading('review')], isAsked: before.view === 'setup' };
  }
  if (before.panel?.type === 'test') {
    return back(`[data-test-row=${JSON.stringify(before.panel.id)}]`, heading('setup'));
  }
  if (before.panel !== null) {
    return back(action('quit-test'), heading('setup'));
  }
  if (before.view === after.view) return null;
  switch (after.view) {
    case 'preparing':
    case 'grading':
      return back(action('cancel-test-request'));
    case 'setup':
      return back(action(`start-${before.preparing ?? 'device'}-test`), heading('setup'));
    case 'answering':
      // The button that asks a model and the one that stops it take turns.
      return back(before.view === 'grading' ? action('grade-with-model') : heading('question'));
    case 'comparing':
    case 'graded':
      return back(heading('feedback'));
    default:
      return null;
  }
}
