import { expect, it } from 'vitest';
import type { TopicsPanel } from './app-state';
import { focusAfter, type TopicMoment } from './topic-focus';

const REST: TopicMoment = {
  openId: 'a',
  panel: null,
  job: 'idle',
  fileCount: 2,
  isMapMade: false,
};
const at = (change: Partial<TopicMoment>): TopicMoment => ({ ...REST, ...change });
const adding: TopicsPanel = { type: 'form', topicId: null };
const editing: TopicsPanel = { type: 'form', topicId: 'a' };
const deleting: TopicsPanel = { type: 'confirm', question: 'delete-topic' };
const replacing: TopicsPanel = { type: 'confirm', question: 'replace-map', madeBy: 'model' };
const target = (before: TopicMoment, after: TopicMoment) => focusAfter(before, after)?.selectors[0];

it('moves into a form and onto a question when they open', () => {
  expect(focusAfter(REST, at({ panel: adding }))).toEqual({
    selectors: ['[data-action="topic-label"]'],
    isAsked: true,
  });
  for (const panel of [deleting, replacing]) {
    expect(focusAfter(REST, at({ panel }))).toEqual({
      selectors: ['[data-topic-panel]'],
      isAsked: true,
    });
  }
  expect(focusAfter(at({ panel: adding }), at({ panel: { ...adding } }))).toBeNull();
});

it('goes back to the control that opened what was closed', () => {
  for (const [panel, action] of [
    [adding, 'new-topic'],
    [editing, 'edit-topic'],
    [deleting, 'delete-topic'],
    [replacing, 'make-model-map'],
  ] as const) {
    expect(target(at({ panel }), REST)).toBe(`[data-action="${action}"]`);
  }
});

it('stays with the list after a topic was added, and leaves a deleted one', () => {
  const other = at({ openId: 'b' });
  expect(target(at({ panel: adding }), other)).toBe('[data-action="new-topic"]');
  expect(target(at({ panel: deleting }), other)).toBe('[data-topic-id][aria-current]');
});

it('follows a model from its question to Cancel, and then to the map or to another try', () => {
  const working = at({ job: 'model' });
  expect(target(at({ panel: replacing }), working)).toBe('[data-action="cancel-model-map"]');
  expect(target(REST, working)).toBe('[data-action="cancel-model-map"]');
  expect(target(working, at({ isMapMade: true }))).toBe('[data-action="open-topic-map"]');
  expect(target(working, REST)).toBe('[data-action="make-model-map"]');
  expect(focusAfter(working, at({ openId: 'b' }))).toBeNull();
  expect(focusAfter(at({ openId: 'b' }), working)).toBeNull();
});

it('goes to the button for files after one was removed, but not when another topic has fewer', () => {
  expect(target(REST, at({ fileCount: 1 }))).toBe('[data-action="add-topic-file"]');
  expect(focusAfter(REST, at({ openId: 'b', fileCount: 1 }))).toBeNull();
});
