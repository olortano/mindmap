import { describe, expect, it } from 'vitest';
import type { Rating } from '../domain/fsrs/fsrs-state';
import type { Subject, Topic } from '../domain/knowledge/subject';
import { recordReview } from '../domain/progress/card-progress';
import type { ImportPreview, Snapshot } from '../domain/snapshot/snapshot';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { sampleSubject } from '../testing/sample-subject';
import { announcementOf } from './announcement';
import {
  type AppAction,
  type AppState,
  actionFor,
  isWriting,
  openCard,
  type ReadyState,
  updateApp,
} from './app-state';
import type { Section } from './sections';

const NOW = Date.UTC(2026, 0, 5, 12);

const sample = sampleSubject('physics');
const speed = {
  id: 'speed-is-a-ratio',
  label: { pl: 'Iloraz', en: 'A ratio' },
  parentId: 'motion',
};
const subject: Subject = { ...sample, mindMap: { nodes: [...sample.mindMap.nodes, speed] } };
const other = sampleSubject('astronomy');
const topic = subject.topics[0] as Topic;

const session = {
  database: inMemoryDatabase(),
  saved: { subjects: [subject, other], progress: [], locale: null, theme: null, singleKeys: null },
};
const opened = updateApp({ status: 'opening' }, { type: 'opened', session });

function run(actions: readonly AppAction[], from: AppState = opened): ReadyState {
  const state = actions.reduce(updateApp, from);
  if (state.status !== 'ready') throw new Error('Expected the app to be ready');
  return state;
}

const go = (section: Section, now = NOW): AppAction => ({ type: 'go', section, now });
const onMap = (action: Extract<AppAction, { type: 'map' }>['action']): AppAction => ({
  type: 'map',
  action,
});
const saving: AppAction = { type: 'rating', step: 'saving' };
const failed: AppAction = { type: 'rating', step: 'failed' };

function rate(state: ReadyState, rating: Rating = 'good', now = NOW): ReadyState {
  const card = openCard(state);
  if (card === null) throw new Error('Expected an open card');
  const progress = recordReview(card, null, rating, now);
  return run([saving, { type: 'reviewed', progress }], state);
}

describe('sections', () => {
  it('starts with the first subject, so that every section opens at once', () => {
    for (const section of ['map', 'review', 'glossary', 'data'] as const) {
      expect(run([go(section)]).screen.name).toBe(section);
    }
  });

  it('keeps the sections that need a subject closed without one', () => {
    const empty = updateApp(opened, {
      type: 'opened',
      session: { ...session, saved: { ...session.saved, subjects: [] } },
    });
    for (const section of ['map', 'review', 'glossary'] as const) {
      expect(run([go(section)], empty)).toBe(empty);
    }
    expect(run([go('data')], empty).screen.name).toBe('data');
  });

  it('keeps the map as it was, and starts it anew for another subject', () => {
    const before = run([go('map'), onMap({ type: 'select', nodeId: 'motion' })]);
    const after = run([go('data'), go('subjects'), { type: 'open-subject', subject }], before);
    expect(after.learning).toEqual(before.learning);
    const changed = run([{ type: 'open-subject', subject: other }], before);
    expect(changed.learning).toMatchObject({ subject: other, map: { selectedId: 'root' } });
  });
});

describe('study', () => {
  it('opens a new topic at once and asks to recall a reviewed one', () => {
    const first = run([go('map'), { type: 'read-topic', topic }]);
    expect(first.screen).toMatchObject({ name: 'study', step: 'open' });
    const again = run([{ type: 'read-topic', topic }], rate(first));
    expect(again.screen).toMatchObject({ name: 'study', step: 'recall' });
    expect(openCard(again)).toBeNull();
    expect(run([{ type: 'reveal' }], again).screen).toMatchObject({ step: 'open' });
  });

  it('returns to the map with a message once a review is saved', () => {
    const state = rate(run([go('map'), { type: 'read-topic', topic }]));
    expect(state.screen.name).toBe('map');
    expect(state.notice).toMatchObject({ type: 'reviewed', name: topic.title });
    expect(state.session.saved.progress).toMatchObject([
      { subjectId: 'physics', cardId: 'topic:motion', reviewCount: 1 },
    ]);
  });

  it('stays while a review is being saved and after saving fails', () => {
    const busy = run([go('map'), { type: 'read-topic', topic }, saving]);
    expect(isWriting(busy)).toBe(true);
    expect(run([{ type: 'back' }, go('data')], busy)).toBe(busy);
    expect(run([failed], busy).screen).toMatchObject({ name: 'study', topic, step: 'failed' });
  });
});

describe('cover', () => {
  const covered = run([go('map'), onMap({ type: 'toggle-cover' })]);

  it('can rate a point only after it is uncovered', () => {
    expect(openCard(covered)).toBeNull();
    const open = run([{ type: 'reveal' }], covered);
    expect(openCard(open)).toMatchObject({ cardId: 'topic:motion' });
  });

  it('saves the rating and goes on to the next covered point', () => {
    const next = rate(run([{ type: 'reveal' }], covered));
    expect(next.learning?.map).toMatchObject({ selectedId: speed.id, cover: { step: 'idle' } });
    const done = rate(run([{ type: 'reveal' }], next));
    expect(done.learning?.map.cover?.step).toBe('done');
    expect(openCard(done)).toBeNull();
    expect(done.session.saved.progress.map(({ cardId }) => cardId)).toEqual([
      'topic:motion',
      `node:${speed.id}`,
    ]);
  });

  it('rates a point only once', () => {
    const next = rate(run([{ type: 'reveal' }], covered));
    expect(openCard(run([onMap({ type: 'select', nodeId: 'motion' })], next))).toBeNull();
  });

  it('keeps the point when saving fails and lets nobody leave before that', () => {
    const busy = run([{ type: 'reveal' }, saving], covered);
    expect(run([go('data'), onMap({ type: 'toggle-cover' })], busy)).toBe(busy);
    const state = run([failed], busy);
    expect(state.learning?.map).toMatchObject({ selectedId: 'motion', cover: { step: 'failed' } });
    expect(openCard(state)).not.toBeNull();
  });

  it('announces positions, opened points and results, but never a covered point', () => {
    const says = (state: ReadyState) => announcementOf(state, 'en', NOW);
    expect(says(covered)).toBe('The points are covered. Covered point 1 of 2');
    const open = run([{ type: 'reveal' }], covered);
    expect(says(open)).toBe('Motion');
    expect(says(rate(open))).toMatch(/^Saved\. “Motion” returns .+\. Covered point 2 of 2$/);
    expect(says(run([onMap({ type: 'leave' })], covered))).toBe('Nothing is covered.');
  });
});

describe('review', () => {
  const start = run([go('review')]);
  const queue = (state: ReadyState) =>
    state.screen.name === 'review' ? state.screen.queue.map(({ id }) => id) : null;

  it('goes through a fixed queue one saved rating at a time', () => {
    expect(queue(start)).toEqual(['topic:motion', `node:${speed.id}`, 'term:speed']);
    expect(openCard(start)).toBeNull();
    const second = rate(run([{ type: 'reveal' }], start), 'again');
    expect(queue(second)).toEqual([`node:${speed.id}`, 'term:speed']);
    expect(second.screen).toMatchObject({ done: 1, step: 'front' });
  });

  it('keeps the card when saving fails', () => {
    const state = run([{ type: 'reveal' }, saving, failed], start);
    expect(queue(state)).toHaveLength(3);
    expect(openCard(state)).toMatchObject({ cardId: 'topic:motion' });
  });

  it('ends empty, has nothing to reveal then, and starts anew when cards are due', () => {
    let state = start;
    for (let card = 0; card < 3; card += 1) state = rate(run([{ type: 'reveal' }], state));
    expect(state.screen).toMatchObject({ queue: [], done: 3 });
    expect(run([{ type: 'reveal' }], state)).toBe(state);
    expect(queue(run([go('review')], state))).toEqual([]);
    const later = NOW + 100 * 86_400_000;
    expect(queue(run([go('review', later)], state))).toHaveLength(3);
  });

  it('does not restart a session that is under way', () => {
    const second = rate(run([{ type: 'reveal' }], start));
    expect(run([go('review')], second)).toBe(second);
  });
});

describe('keys', () => {
  const press = (state: ReadyState, shortcut: Parameters<typeof actionFor>[1]) => {
    const action = actionFor(state, shortcut, NOW);
    return action === null ? state : run([action], state);
  };

  it('use Escape for the innermost thing that is open', () => {
    const study = run([go('map'), { type: 'read-topic', topic }]);
    expect(press(study, { type: 'back' }).screen.name).toBe('map');
    const map = run([go('map'), onMap({ type: 'toggle-cover' })]);
    const uncovered = press(map, { type: 'back' });
    expect(uncovered.learning?.map.cover).toBeNull();
    expect(press(uncovered, { type: 'back' })).toBe(uncovered);
    const review = run([go('review')]);
    expect(press(review, { type: 'back' })).toBe(review);
  });

  it('move on the map only', () => {
    const map = run([go('map')]);
    expect(press(map, { type: 'step', step: 'child' }).learning?.map.selectedId).toBe('motion');
    const glossary = run([go('glossary')]);
    for (const type of ['cover', 'focus', 'reveal'] as const) {
      expect(press(glossary, { type })).toBe(glossary);
    }
    expect(press(glossary, { type: 'step', step: 'next' })).toBe(glossary);
  });
});

describe('data', () => {
  it('ignores an export that ends after the user left', () => {
    const state = run([
      go('data'),
      { type: 'export', state: 'saving' },
      go('subjects'),
      { type: 'export', state: 'saved' },
    ]);
    expect(state.screen).toEqual({ name: 'subjects' });
  });

  it('stays locked when the check of another file ends during an import', () => {
    const file = { fileName: 'a.json', snapshot: {} as Snapshot, preview: {} as ImportPreview };
    const importing = run([
      go('data'),
      { type: 'import', state: { ...file, status: 'importing' } },
    ]);
    for (const state of [
      { ...file, status: 'ready' },
      { status: 'rejected', fileName: 'b.json', problems: [] },
      { status: 'failed', during: 'check' },
    ] as const) {
      expect(run([{ type: 'import', state }], importing)).toBe(importing);
    }
    const ended = run([{ type: 'import', state: { status: 'done' } }], importing);
    expect(isWriting(ended)).toBe(false);
  });

  it('takes imported preferences only where the user has not chosen', () => {
    const state = run([
      { type: 'choose', preference: { theme: 'dark', singleKeys: false } },
      {
        type: 'reload',
        saved: { ...session.saved, locale: 'pl', theme: 'light', singleKeys: true },
      },
    ]);
    expect(state.session.saved).toMatchObject({ locale: 'pl', theme: 'dark', singleKeys: false });
  });

  it('continues with the fresh copy of the subject, and anew when a selected point is gone', () => {
    const before = run([go('map'), onMap({ type: 'select', nodeId: speed.id })]);
    const reload = (subjects: readonly Subject[]) =>
      run([{ type: 'reload', saved: { ...session.saved, subjects } }], before).learning;
    const fresh = structuredClone(subject);
    expect(reload([other, fresh])?.subject).toBe(fresh);
    expect(reload([other, fresh])?.map.selectedId).toBe(speed.id);
    expect(reload([other, sample])).toMatchObject({ subject: sample, map: { selectedId: 'root' } });
    expect(reload([other])?.subject).toBe(other);
  });
});

it('keeps a warning about a setting while the user works on the map', () => {
  const state = run([
    go('map'),
    { type: 'setting-not-saved' },
    onMap({ type: 'step', step: 'child' }),
  ]);
  expect(state.notice).toEqual({ type: 'setting-not-saved' });
});
