import { describe, expect, it } from 'vitest';
import { type CivilDate, parseCivilDate } from '../calendar/civil-date';
import {
  applyChange,
  createEntry,
  EMPTY_ORGANIZER,
  type EntryDraft,
  entryTaskId,
  type Organizer,
  topicTaskId,
  withCompletion,
  withDraft,
} from './entry';

const day = (text: string): CivilDate => {
  const date = parseCivilDate(text);
  if (date === null) throw new Error(`Not a day: ${text}`);
  return date;
};

const draft: EntryDraft = {
  subjectId: 'statistics',
  kind: 'exam',
  note: 'room 12',
  date: day('2026-12-25'),
  time: null,
  weight: 60,
};
const exam = createEntry(draft, 'exam', 1000);
const quiz = createEntry({ ...draft, kind: 'quiz' }, 'quiz', 1000);

it('starts open, with the moment it was made', () => {
  expect(exam).toEqual({ ...draft, id: 'exam', isCompleted: false, updatedAt: 1000 });
});

describe('withCompletion', () => {
  it('can be completed and opened again', () => {
    const completed = withCompletion(exam, true, 2000);
    expect(completed).toEqual({ ...exam, isCompleted: true, updatedAt: 2000 });
    expect(withCompletion(completed, false, 3000)).toEqual({ ...exam, updatedAt: 3000 });
  });

  it('counts as later even when the clock was set back', () => {
    expect(withCompletion(exam, true, 5).updatedAt).toBe(1001);
  });
});

describe('withDraft', () => {
  const next: EntryDraft = { ...draft, subjectId: null, kind: 'project', note: '', weight: 30 };

  it('replaces what the student can change and keeps the entry the same one', () => {
    const completed = withCompletion(exam, true, 2000);
    expect(withDraft(completed, next, 3000)).toEqual({
      ...next,
      id: 'exam',
      isCompleted: true,
      updatedAt: 3000,
    });
  });

  it('counts as later even when the clock was set back', () => {
    expect(withDraft(exam, next, 5).updatedAt).toBe(1001);
  });
});

describe('applyChange', () => {
  const ticked = { day: day('2026-12-20'), taskId: 'entry:exam' };
  const tickedNextDay = { ...ticked, day: day('2026-12-21') };
  const organizer: Organizer = { entries: [exam, quiz], checks: [ticked, tickedNextDay] };

  it('adds an entry and replaces the one with the same id', () => {
    const added = applyChange(EMPTY_ORGANIZER, { type: 'save-entry', entry: exam });
    expect(added).toEqual({ entries: [exam], checks: [] });
    const completed = withCompletion(exam, true, 2000);
    const { entries } = applyChange(organizer, { type: 'save-entry', entry: completed });
    expect(entries).toHaveLength(2);
    expect(entries).toEqual(expect.arrayContaining([completed, quiz]));
  });

  it('removes one entry and keeps the rest', () => {
    expect(applyChange(organizer, { type: 'remove-entry', entry: exam })).toEqual({
      entries: [quiz],
      checks: [ticked, tickedNextDay],
    });
  });

  it('ticks a task once and clears it for that day only', () => {
    const once = applyChange(EMPTY_ORGANIZER, { type: 'check', check: ticked });
    expect(once.checks).toEqual([ticked]);
    expect(applyChange(once, { type: 'check', check: ticked })).toEqual(once);
    expect(applyChange(organizer, { type: 'uncheck', check: ticked })).toEqual({
      entries: [exam, quiz],
      checks: [tickedNextDay],
    });
  });
});

it('names tasks so that a topic and an entry never share an id', () => {
  expect(topicTaskId('statistics', 'variance')).toBe('topic:statistics/variance');
  expect(entryTaskId('variance')).toBe('entry:variance');
});
