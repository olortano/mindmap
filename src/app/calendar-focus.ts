import type { FocusMove } from './intake-focus';
import type { OrganizerState } from './organizer-state';

const action = (name: string) => `[data-action="${name}"]`;
const CHOSEN_DAY = '[aria-selected="true"] > [data-day]';

type Moment = Pick<OrganizerState, 'panel' | 'message'>;

export function focusAfter({ panel: before }: Moment, after: Moment): FocusMove | null {
  const { panel, message } = after;
  if (panel === null) {
    if (before === null) return null;
    const isCancelledFile = before.type === 'import' && message?.type !== 'imported';
    return {
      selectors: isCancelledFile ? [action('choose-text-file'), CHOSEN_DAY] : [CHOSEN_DAY],
      isAsked: false,
    };
  }
  if (panel.type === 'entry') {
    if (before?.type === 'entry' && before.focusRequests === panel.focusRequests) return null;
    return { selectors: [action('entry-title')], isAsked: true };
  }
  if (before?.type !== 'import' || before.id !== panel.id) {
    return { selectors: ['[data-import-title]'], isAsked: true };
  }
  if (before.ai.name === panel.ai.name) return null;
  return {
    selectors:
      panel.ai.name === 'asking'
        ? [action('cancel-ai')]
        : [action('read-with-ai'), '[data-import-title]'],
    isAsked: false,
  };
}
