import { describe, expect, it } from 'vitest';
import { type CivilDate, parseCivilDate } from '../domain/calendar/civil-date';
import {
  createEntry,
  EMPTY_ORGANIZER,
  type Organizer,
  type OrganizerChange,
  withCompletion,
} from '../domain/organizer/entry';
import {
  type OrganizerAction,
  type OrganizerState,
  startOrganizer,
  updateOrganizer,
  withChange,
  withFailedChange,
} from './organizer-state';

const NOW = Date.UTC(2026, 11, 20, 12);

function day(text: string): CivilDate {
  const date = parseCivilDate(text);
  if (date === null) throw new Error(`Expected a day: ${text}`);
  return date;
}

const exam = createEntry(
  {
    subjectId: 'physics',
    kind: 'exam',
    note: '',
    date: day('2026-12-25'),
    time: null,
    weight: 60,
  },
  'exam-1',
  NOW,
);
const saved: Organizer = { entries: [exam], checks: [] };
const saveExam: OrganizerChange = { type: 'save-entry', entry: exam };

const run = (actions: readonly OrganizerAction[], from = startOrganizer()): OrganizerState =>
  actions.reduce(updateOrganizer, from);
const type = (text: string, isUnderstood = false): OrganizerAction => ({
  type: 'type',
  text,
  isUnderstood,
});
const adding = run([type('physics exam Fri', true), { type: 'add', entryId: 'exam-1' }]);

describe('the quick add', () => {
  it('says what is wrong only after the text was sent', () => {
    expect(run([type('physics')]).input.name).toBe('typing');
    expect(run([type('physics'), { type: 'reject' }])).toMatchObject({
      text: 'physics',
      input: { name: 'rejected' },
    });
  });

  it('keeps saying it until the text is understood or gone', () => {
    const rejected = run([type('physics'), { type: 'reject' }]);
    expect(run([type('physics ex')], rejected).input.name).toBe('rejected');
    expect(run([type('physics exam Fri', true)], rejected).input.name).toBe('typing');
    expect(run([type('  ')], rejected).input.name).toBe('typing');
  });

  it('locks the text while it is being saved, but not the calendar', () => {
    expect(run([type('other'), { type: 'reject' }], adding)).toBe(adding);
    expect(run([{ type: 'choose-view', view: 'week' }], adding)).toMatchObject({
      view: 'week',
      input: { name: 'saving' },
    });
  });

  it('empties the field once the entry is saved', () => {
    expect(withChange(adding, saveExam, EMPTY_ORGANIZER)).toMatchObject({
      text: '',
      input: { name: 'typing' },
      message: { type: 'added', entry: exam },
    });
  });

  it('keeps the text when saving fails, and can send it again', () => {
    const failed = withFailedChange(adding, saveExam);
    expect(failed).toMatchObject({
      text: 'physics exam Fri',
      input: { name: 'failed' },
      message: null,
    });
    expect(run([{ type: 'add', entryId: 'exam-2' }], failed).input).toEqual({
      name: 'saving',
      entryId: 'exam-2',
    });
  });

  it('forgets what was added with the next letter, but not what can be undone', () => {
    const added = withChange(adding, saveExam, EMPTY_ORGANIZER);
    expect(run([type('s')], added).message).toBeNull();
    const removed = withChange(startOrganizer(), { type: 'remove-entry', entry: exam }, saved);
    expect(run([type('s')], removed).message).toEqual({ type: 'removed', entry: exam });
  });
});

describe('the last change', () => {
  const messageOf = (change: OrganizerChange, before: Organizer) =>
    withChange(startOrganizer(), change, before).message;

  it('tells a restored, a completed and a reopened entry apart', () => {
    const completed = withCompletion(exam, true, NOW + 1);
    expect(messageOf(saveExam, EMPTY_ORGANIZER)).toEqual({ type: 'restored', entry: exam });
    expect(messageOf({ type: 'save-entry', entry: completed }, saved)).toEqual({
      type: 'completed',
      entry: completed,
    });
    expect(messageOf(saveExam, { entries: [completed], checks: [] })).toEqual({
      type: 'reopened',
      entry: exam,
    });
  });

  it('names a ticked task', () => {
    const check = { day: day('2026-12-20'), taskId: 'topic:physics/motion' };
    expect(messageOf({ type: 'check', check }, saved)).toEqual({ type: 'checked', check });
    expect(messageOf({ type: 'uncheck', check }, saved)).toEqual({ type: 'unchecked', check });
  });

  it('can undo a deletion until the entry is back, whatever else happens meanwhile', () => {
    const remove: OrganizerChange = { type: 'remove-entry', entry: exam };
    const check = { day: day('2026-12-20'), taskId: 'topic:physics/motion' };
    const removed = withChange(startOrganizer(), remove, saved);
    const ticked = withChange(removed, { type: 'check', check }, EMPTY_ORGANIZER);
    expect(ticked).toMatchObject({ message: { type: 'checked' }, removed: exam });
    expect(withFailedChange(ticked, saveExam).removed).toEqual(exam);
    expect(withChange(ticked, saveExam, EMPTY_ORGANIZER).removed).toBeNull();
    const other = { ...exam, id: 'exam-2' };
    const second = withChange(ticked, { type: 'remove-entry', entry: other }, saved);
    expect(second.removed).toEqual(other);
  });

  it('leaves the typed text alone when another change is saved or fails', () => {
    const typed = run([type('stats ex')]);
    const other: OrganizerChange = { type: 'remove-entry', entry: exam };
    expect(withChange(typed, other, saved).text).toBe('stats ex');
    expect(withFailedChange(typed, other)).toMatchObject({
      text: 'stats ex',
      input: { name: 'typing' },
      message: { type: 'not-saved', change: other },
    });
    expect(withFailedChange(adding, other).input.name).toBe('saving');
  });
});

it('follows today until a day is chosen', () => {
  expect(startOrganizer().day).toBeNull();
  const chosen = run([{ type: 'choose-day', day: day('2026-12-25') }]);
  expect(chosen.day).toBe('2026-12-25');
  expect(run([{ type: 'choose-day', day: null }], chosen).day).toBeNull();
});
