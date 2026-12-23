import type { FocusMove } from './intake-focus';
import type { OrganizerState } from './organizer-state';

const action = (name: string) => `[data-action="${name}"]`;

type Moment = Pick<OrganizerState, 'form'>;

export function focusAfter({ form: before }: Moment, { form: after }: Moment): FocusMove | null {
  if (after !== null) {
    if (before?.id === after.id && before.focusRequests === after.focusRequests) return null;
    return { selectors: [action('entry-title')], isAsked: true };
  }
  if (before === null) return null;
  return {
    selectors: [`[data-entry-id="${before.id}"] ${action('edit-entry')}`, action('add-assessment')],
    isAsked: false,
  };
}
