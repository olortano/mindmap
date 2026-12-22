import { describe, expect, it } from 'vitest';
import { type Outline, outlineOf } from '../domain/knowledge/outline';
import { sampleSubject } from '../testing/sample-subject';
import {
  coverPosition,
  isCovered,
  type MapAction,
  type MapState,
  moveOn,
  pathTo,
  startMap,
  updateMap,
  visibleOutline,
  withCoverStep,
} from './map-state';

const node = (id: string, parentId: string | null) => ({ id, parentId, label: { pl: id, en: id } });
const outline: Outline = outlineOf({
  ...sampleSubject(),
  mindMap: {
    nodes: [
      node('root', null),
      node('a', 'root'),
      node('a1', 'a'),
      node('a2', 'a'),
      node('b', 'root'),
      node('b1', 'b'),
    ],
  },
});

const run = (actions: readonly MapAction[], from: MapState = startMap(outline)) =>
  actions.reduce((map, action) => updateMap(map, action, outline), from);
const select = (nodeId: string): MapAction => ({ type: 'select', nodeId });
const focus: MapAction = { type: 'toggle-focus' };
const cover: MapAction = { type: 'toggle-cover' };
const reveal: MapAction = { type: 'reveal' };
const leave: MapAction = { type: 'leave' };

const shown = (map: MapState) => visibleOutline(outline, map).map(({ node: { id } }) => id);
const coveredIds = (map: MapState) =>
  shown(map).filter((id) => isCovered(map, visibleOutline(outline, map), id));

describe('focus', () => {
  it('shows the branch of the selected point and then the whole map again', () => {
    expect(shown(run([select('a'), focus]))).toEqual(['a', 'a1', 'a2']);
    expect(shown(run([select('a2'), focus]))).toEqual(['a', 'a1', 'a2']);
    expect(run([select('a2'), focus, focus])).toEqual(run([select('a2')]));
  });

  it('does nothing for the subject itself', () => {
    const map = run([]);
    expect(run([focus], map)).toBe(map);
  });

  it('keeps the arrow keys inside the branch', () => {
    const focused = run([select('a'), focus]);
    expect(run([{ type: 'step', step: 'parent' }], focused)).toBe(focused);
    expect(run([{ type: 'step', step: 'last' }], focused).selectedId).toBe('a2');
  });

  it('ends when a search leads out of the branch', () => {
    const focused = run([select('a'), focus]);
    expect(run([select('a1')], focused).focusId).toBe('a');
    expect(run([select('b1')], focused)).toMatchObject({ selectedId: 'b1', focusId: null });
  });
});

describe('cover', () => {
  it('hides everything but the root, clears the search and starts at the first point', () => {
    const map = run([select('b1'), { type: 'search', query: 'b' }, cover]);
    expect(coveredIds(map)).toEqual(['a', 'a1', 'a2', 'b', 'b1']);
    expect(map).toMatchObject({ selectedId: 'a', query: '' });
  });

  it('covers only the focused branch and leaves its root readable', () => {
    const map = run([select('b'), focus, cover]);
    expect(coveredIds(map)).toEqual(['b1']);
    expect(map.selectedId).toBe('b1');
  });

  it('uncovers the selected point with a key and any point with a click', () => {
    expect(coveredIds(run([cover, reveal]))).toEqual(['a1', 'a2', 'b', 'b1']);
    const clicked = run([cover, { type: 'activate', nodeId: 'b' }]);
    expect(coveredIds(clicked)).toEqual(['a', 'a1', 'a2', 'b1']);
    expect(clicked.selectedId).toBe('b');
  });

  it('moves over covered points without uncovering them', () => {
    const map = run([cover, { type: 'step', step: 'next' }, select('b')]);
    expect(coveredIds(map)).toHaveLength(5);
  });

  it('goes on to the next covered point and wraps around to the ones left out', () => {
    let map = run([cover, { type: 'activate', nodeId: 'b' }]);
    map = moveOn(map, outline);
    expect(map.selectedId).toBe('b1');
    map = moveOn(run([reveal], map), outline);
    expect(map.selectedId).toBe('a');
  });

  it('says when nothing is left, until the user picks another point', () => {
    const branch = run([select('b'), focus, cover, reveal]);
    const done = moveOn(branch, outline);
    expect(done.cover?.step).toBe('done');
    expect(run([select('b1')], done).cover?.step).toBe('idle');
  });

  it('moves past a rated point when the branch changes', () => {
    const rated = moveOn(run([cover, select('a2'), reveal]), outline);
    const back = run([select('a2'), focus], rated);
    expect(back).toMatchObject({ focusId: 'a', selectedId: 'a1' });
    const done = moveOn(run([select('b'), focus, cover, reveal]), outline);
    expect(run([focus], done)).toMatchObject({ focusId: null, selectedId: 'a' });
  });

  it('stands still while a rating is being saved', () => {
    const saving = withCoverStep(run([cover, reveal]), 'saving');
    expect(run([select('b'), cover, focus, leave, reveal], saving)).toBe(saving);
    const failed = withCoverStep(saving, 'failed');
    expect(failed.selectedId).toBe('a');
    expect(run([select('b')], failed).cover?.step).toBe('idle');
  });

  it('selects a covered point when focus turns the selected one into the root', () => {
    const map = run([cover, focus]);
    expect(map).toMatchObject({ focusId: 'a', selectedId: 'a1' });
    expect(coveredIds(map)).toEqual(['a1', 'a2']);
  });

  it('counts the points from the first one below the root', () => {
    expect(coverPosition(outline, 'a2')).toEqual({ position: 3, total: 5 });
    expect(coverPosition(outline, 'root')).toBeNull();
  });
});

it('leaves Cover first, then the focused branch, then stays', () => {
  const both = run([select('a'), focus, cover]);
  const focused = run([leave], both);
  expect([focused.cover, focused.focusId]).toEqual([null, 'a']);
  const whole = run([leave], focused);
  expect(whole.focusId).toBeNull();
  expect(run([leave], whole)).toBe(whole);
});

it('lists the points above a point from the top', () => {
  expect(pathTo(outline, 'a2').map((item) => item.node.id)).toEqual(['root', 'a']);
  expect(pathTo(outline, 'root')).toEqual([]);
});

it('keeps the outline closed at first, and leaves it alone when the map moves', () => {
  expect(startMap(outline).isOutlineOpen).toBe(false);
  const opened = run([{ type: 'toggle-outline' }, select('b'), focus, leave]);
  expect(opened.isOutlineOpen).toBe(true);
  expect(run([{ type: 'toggle-outline' }], opened).isOutlineOpen).toBe(false);
});
