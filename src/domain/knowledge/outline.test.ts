import { describe, expect, it } from 'vitest';
import { subjectWithTree } from '../../testing/sample-subject';
import { branchOf, focusTarget, type Outline, outlineOf, type Step, stepFrom } from './outline';

const outline = outlineOf(
  subjectWithTree([
    ['b1', 'b'],
    ['root', null],
    ['a', 'root'],
    ['b', 'root'],
    ['a1', 'a'],
    ['a2', 'a'],
    ['a2x', 'a2'],
    ['c', 'root'],
  ]),
);

const shape = (items: Outline) =>
  items.map(({ node, parentId, depth, childIds }) => [node.id, parentId, depth, childIds.join()]);

it('reads the map depth-first with children in file order', () => {
  expect(shape(outline)).toEqual([
    ['root', null, 0, 'a,b,c'],
    ['a', 'root', 1, 'a1,a2'],
    ['a1', 'a', 2, ''],
    ['a2', 'a', 2, 'a2x'],
    ['a2x', 'a2', 3, ''],
    ['b', 'root', 1, 'b1'],
    ['b1', 'b', 2, ''],
    ['c', 'root', 1, ''],
  ]);
});

it('cuts out a branch as an outline of its own', () => {
  expect(shape(branchOf(outline, 'a'))).toEqual([
    ['a', null, 0, 'a1,a2'],
    ['a1', 'a', 1, ''],
    ['a2', 'a', 1, 'a2x'],
    ['a2x', 'a2', 2, ''],
  ]);
  expect(shape(branchOf(outline, 'c'))).toEqual([['c', null, 0, '']]);
  expect(branchOf(outline, 'root')).toEqual(outline);
  expect(branchOf(outline, 'unknown')).toEqual([]);
});

it.each([
  ['a2', 'a2'],
  ['a1', 'a'],
  ['b1', 'b'],
  ['root', null],
  ['c', null],
  ['unknown', null],
])('focuses the branch of %s on %s', (id, target) => {
  expect(focusTarget(outline, id)).toBe(target);
});

describe('stepFrom', () => {
  it.each<[string, Step, string]>([
    ['a2x', 'next', 'b'],
    ['b', 'previous', 'a2x'],
    ['a2x', 'parent', 'a2'],
    ['a', 'child', 'a1'],
    ['a2', 'first', 'root'],
    ['a2', 'last', 'c'],
    ['root', 'previous', 'root'],
    ['root', 'parent', 'root'],
    ['c', 'next', 'c'],
    ['a1', 'child', 'a1'],
    ['unknown', 'next', 'unknown'],
  ])('from %s, %s leads to %s', (id, step, target) => {
    expect(stepFrom(outline, id, step)).toBe(target);
  });

  it('does not leave a focused branch', () => {
    const branch = branchOf(outline, 'a2');
    expect(stepFrom(branch, 'a2', 'parent')).toBe('a2');
    expect(stepFrom(branch, 'a2x', 'next')).toBe('a2x');
  });
});
