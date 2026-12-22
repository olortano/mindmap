import type { Delivery } from './intake-delivery';
import type { IntakeRun, IntakeWork } from './intake-run';

/** What decides which controls are on the screen. */
export interface IntakeMoment {
  readonly run: IntakeRun['step'];
  readonly question: IntakeWork['question'];
  readonly delivery: Delivery['step'];
  readonly generation: number;
}

export interface FocusMove {
  /** The first one that is on the screen gets the focus. */
  readonly selectors: readonly string[];
  /** The student asked for it. Other moves only bring back a focus that got lost. */
  readonly isAsked: boolean;
}

const action = (name: string) => `[data-action="${name}"]`;

const AFTER_RUN: Readonly<Record<IntakeRun['step'], readonly string[]>> = {
  idle: [action('choose-file')],
  reading: [action('choose-file')],
  ready: [action('prepare-notes'), action('start-blank')],
  distilling: [action('cancel-notes')],
  stopped: [action('prepare-notes'), action('start-blank')],
  arrived: ['[data-question]'],
  finished: ['[role="tab"][aria-selected="true"]'],
};

const AFTER_DELIVERY: Readonly<Record<Delivery['step'], readonly string[]>> = {
  idle: [action('open-pull-request')],
  confirming: ['[data-delivery]'],
  'asking-for-code': [action('cancel-delivery')],
  'waiting-for-approval': [action('cancel-delivery')],
  sending: [action('cancel-delivery')],
  sent: ['[data-pull-request]'],
  failed: [action('retry-delivery')],
};

export function focusAfter(before: IntakeMoment, after: IntakeMoment): FocusMove | null {
  const hasNewQuestion = after.question !== null && after.question !== before.question;
  if (hasNewQuestion) return { selectors: ['[data-question]'], isAsked: true };
  if (after.generation !== before.generation) {
    const isFromModel = after.run === 'finished' && before.run !== 'finished';
    return isFromModel
      ? { selectors: AFTER_RUN.finished, isAsked: false }
      : { selectors: ['[data-field="title.pl"]'], isAsked: true };
  }
  if (after.run !== before.run) return { selectors: AFTER_RUN[after.run], isAsked: false };
  if (after.question !== before.question) {
    // The student kept the set, so the focus goes back to where the question came from.
    const opener = before.question === 'blank' ? 'start-blank' : 'prepare-notes';
    return { selectors: [action(opener), ...AFTER_RUN[after.run]], isAsked: false };
  }
  if (after.delivery === before.delivery) return null;
  return {
    selectors: AFTER_DELIVERY[after.delivery],
    isAsked: after.delivery === 'confirming',
  };
}
