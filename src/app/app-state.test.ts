import { expect, it } from 'vitest';
import type { Subject, Topic } from '../domain/knowledge/subject';
import { recordReview } from '../domain/progress/topic-progress';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { sampleSubject } from '../testing/sample-subject';
import { type AppAction, type AppState, findProgress, updateApp } from './app-state';

const subject: Subject = sampleSubject();
const topic: Topic | undefined = subject.topics[0];
if (topic === undefined) throw new Error('The sample subject needs a topic');

const session = {
  database: inMemoryDatabase(),
  saved: { subjects: [subject], progress: [], locale: null, theme: null },
};
const progress = recordReview({ subjectId: subject.id, topicId: topic.id }, null, 'good', 1_000);

const run = (actions: readonly AppAction[], from: AppState = { status: 'opening' }) =>
  actions.reduce(updateApp, from);

const openTopic: readonly AppAction[] = [
  { type: 'opened', session },
  { type: 'show-topics', subject },
  { type: 'show-topic', topic },
];

const screenOf = (state: AppState) => (state.status === 'ready' ? state.screen : null);

it('opens the explanation at once for a new topic and asks to recall a reviewed one', () => {
  const first = run(openTopic);
  expect(screenOf(first)).toMatchObject({ name: 'study', step: 'open' });
  const again = run(
    [
      { type: 'reviewed', progress },
      { type: 'show-topic', topic },
    ],
    first,
  );
  expect(screenOf(again)).toMatchObject({ name: 'study', step: 'recall' });
});

it('returns to the topics with a message once a review is saved', () => {
  const state = run([
    ...openTopic,
    { type: 'study', step: 'saving' },
    { type: 'reviewed', progress },
  ]);
  if (state.status !== 'ready') throw new Error('Expected the app to be ready');
  expect(state.screen.name).toBe('topics');
  expect(state.notice).toEqual({ type: 'reviewed', topic, progress });
  expect(findProgress(state.session.saved.progress, subject, topic)).toEqual(progress);
});

it('stays on the topic while a review is being saved and after saving fails', () => {
  const saving = run([...openTopic, { type: 'study', step: 'saving' }]);
  expect(run([{ type: 'back' }, { type: 'show-data' }], saving)).toBe(saving);
  const failed = run([{ type: 'study', step: 'failed' }], saving);
  expect(screenOf(failed)).toMatchObject({ name: 'study', topic, step: 'failed' });
});

it('comes back from the data screen to the exact place it was opened from', () => {
  const before = run(openTopic);
  const after = run([{ type: 'show-data' }, { type: 'show-data' }, { type: 'back' }], before);
  expect(screenOf(after)).toEqual(screenOf(before));
});

it('ignores an export that ends after the user left the data screen', () => {
  const state = run([
    { type: 'opened', session },
    { type: 'show-data' },
    { type: 'export', state: 'saving' },
    { type: 'back' },
    { type: 'export', state: 'saved' },
  ]);
  expect(screenOf(state)).toEqual({ name: 'subjects' });
});

it('takes imported preferences only where the user has not chosen', () => {
  const state = run([
    { type: 'opened', session },
    { type: 'choose', preference: { theme: 'dark' } },
    { type: 'reload', saved: { subjects: [subject], progress: [], locale: 'pl', theme: 'light' } },
  ]);
  if (state.status !== 'ready') throw new Error('Expected the app to be ready');
  expect(state.session.saved).toMatchObject({ locale: 'pl', theme: 'dark' });
});
