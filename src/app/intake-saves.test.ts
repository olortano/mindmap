import { afterEach, expect, it, vi } from 'vitest';
import type { IntakeDraft } from '../domain/kb-intake/intake-draft';
import { draftOf } from '../testing/sample-intake-draft';
import { appealReply } from '../testing/sample-study-set';
import { draftSaves, type SaveState } from './intake-saves';

afterEach(() => vi.restoreAllMocks());

const version = (updatedAt: number) => draftOf(appealReply, updatedAt);

function harness() {
  const written: number[] = [];
  const states: SaveState[] = [];
  const pending: { resolve: () => void; reject: (error: Error) => void }[] = [];
  const saves = draftSaves(
    (draft: IntakeDraft) =>
      new Promise((resolve, reject) => {
        written.push(draft.updatedAt);
        pending.push({ resolve, reject });
      }),
    (state) => states.push(state),
  );
  const settle = async (error?: Error) => {
    const next = pending.shift();
    if (error === undefined) next?.resolve();
    else next?.reject(error);
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { saves, written, states, settle };
}

it('writes one version at a time and skips those that are already old', async () => {
  const { saves, written, states, settle } = harness();
  for (const at of [1, 2, 3]) saves.save(version(at));
  expect(written).toEqual([1]);
  await settle();
  expect(written).toEqual([1, 3]);
  expect(states).toEqual(['saving']);
  await settle();
  expect(states).toEqual(['saving', 'saved']);
});

it('finishes only when the newest version is written', async () => {
  const { saves, settle } = harness();
  let isFinished = false;
  await saves.finish();
  saves.save(version(1));
  saves.save(version(2));
  const finish = saves.finish().then(() => {
    isFinished = true;
  });
  await settle();
  expect(isFinished).toBe(false);
  await settle();
  await finish;
  expect(isFinished).toBe(true);
});

it('reports a failure without the text of the set, and saves again', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { saves, states, settle } = harness();
  saves.save(version(1));
  await settle(new Error('quotes Odwołanie'));
  expect(states).toEqual(['saving', 'failed']);
  expect(JSON.stringify(log.mock.calls)).not.toContain('Odwołanie');
  saves.save(version(1));
  await settle();
  expect(states.at(-1)).toBe('saved');
});
