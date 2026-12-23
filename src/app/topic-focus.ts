import type { TopicsPanel } from './app-state';
import type { FocusMove } from './intake-focus';
import type { TopicJob } from './topic-work';

/** What decides which controls are on the screen. */
export interface TopicMoment {
  readonly openId: string | null;
  readonly panel: TopicsPanel | null;
  /** Of the open topic, as is the rest. */
  readonly job: TopicJob['name'];
  readonly fileCount: number;
  /** Whether the last job made a map. */
  readonly isMapMade: boolean;
}

const action = (name: string) => `[data-action="${name}"]`;

export function focusAfter(before: TopicMoment, after: TopicMoment): FocusMove | null {
  const { panel, job } = after;
  const back = (...selectors: string[]): FocusMove => ({ selectors, isAsked: false });
  if (panel !== null) {
    if (JSON.stringify(panel) === JSON.stringify(before.panel)) return null;
    return {
      selectors: [panel.type === 'form' ? action('topic-label') : '[data-topic-panel]'],
      isAsked: true,
    };
  }
  if (before.panel !== null) {
    if (job === 'model') return back(action('cancel-model-map'));
    const opener = openerOf(before.panel);
    // The same buttons of another topic are no way back: one of them would delete that topic too.
    const isElsewhere = before.openId !== after.openId && opener !== action('new-topic');
    return isElsewhere ? back('[data-topic-id][aria-current]', action('new-topic')) : back(opener);
  }
  if (before.openId !== after.openId) return null;
  // The button that starts a model and the one that stops it take turns.
  if (before.job !== 'model' && job === 'model') return back(action('cancel-model-map'));
  if (before.job === 'model' && job !== 'model') {
    return back(action(after.isMapMade ? 'open-topic-map' : 'make-model-map'));
  }
  return after.fileCount < before.fileCount ? back(action('add-topic-file')) : null;
}

function openerOf(panel: TopicsPanel): string {
  if (panel.type === 'form') return action(panel.topicId === null ? 'new-topic' : 'edit-topic');
  return action(panel.question === 'delete-topic' ? 'delete-topic' : `make-${panel.madeBy}-map`);
}
