import { describe, expect, it } from 'vitest';
import { type CivilDate, parseCivilDate } from '../domain/calendar/civil-date';
import {
  createEntry,
  EMPTY_ORGANIZER,
  type Organizer,
  withCompletion,
} from '../domain/organizer/entry';
import {
  type EntryChange,
  leaveOrganizer,
  type OrganizerAction,
  type OrganizerState,
  startOrganizer,
  updateOrganizer,
  withChange,
  withFailedChange,
  withImport,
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
const saveExam: EntryChange = { type: 'save-entry', entry: exam };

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
  const messageOf = (change: EntryChange, before: Organizer) =>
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

  it('can undo a deletion until the entry is back, whatever else happens meanwhile', () => {
    const remove: EntryChange = { type: 'remove-entry', entry: exam };
    const other = { ...exam, id: 'exam-2' };
    const removed = withChange(startOrganizer(), remove, { entries: [exam, other], checks: [] });
    const completed = withCompletion(other, true, NOW + 1);
    const later = withChange(
      removed,
      { type: 'save-entry', entry: completed },
      { entries: [other], checks: [] },
    );
    expect(later).toMatchObject({ message: { type: 'completed' }, removed: exam });
    expect(withFailedChange(later, saveExam).removed).toEqual(exam);
    expect(withChange(later, saveExam, EMPTY_ORGANIZER).removed).toBeNull();
    const second = withChange(later, { type: 'remove-entry', entry: other }, saved);
    expect(second.removed).toEqual(other);
  });

  it('leaves the typed text alone when another change is saved or fails', () => {
    const typed = run([type('stats ex')]);
    const other: EntryChange = { type: 'remove-entry', entry: exam };
    expect(withChange(typed, other, saved).text).toBe('stats ex');
    expect(withFailedChange(typed, other)).toMatchObject({
      text: 'stats ex',
      input: { name: 'typing' },
      message: { type: 'not-saved', change: other },
    });
    expect(withFailedChange(adding, other).input.name).toBe('saving');
  });
});

describe('the panel of the calendar', () => {
  const panel = (action: Extract<OrganizerAction, { type: 'panel' }>['action']) =>
    ({ type: 'panel', action }) as const;
  const open = panel({ type: 'open-entry', id: exam.id, date: exam.date });
  const saving = run([type('stats ex'), open, panel({ type: 'save-entry' })]);
  const file = { id: 'file', fileName: 'a.txt', rows: [], unread: [] };

  it('closes after a save, shows the day and leaves the text of the quick add alone', () => {
    expect(withChange(saving, saveExam, EMPTY_ORGANIZER)).toMatchObject({
      panel: null,
      day: '2026-12-25',
      text: 'stats ex',
      message: { type: 'added', entry: exam },
    });
  });

  it('keeps the form when saving fails, and saves under the same id again', () => {
    const failed = withFailedChange(saving, saveExam);
    expect(failed).toMatchObject({
      panel: { id: exam.id, step: { name: 'failed' } },
      message: null,
    });
    expect(run([panel({ type: 'save-entry' })], failed).panel).toMatchObject({ id: exam.id });
  });

  it('stays while the student is on another screen, but a refused file is forgotten', () => {
    const refused = run([open, { type: 'refuse-file', refusal: 'empty' }]);
    expect(refused).toMatchObject({ panel: { type: 'entry' }, refusal: 'empty' });
    expect(leaveOrganizer(refused)).toEqual({ ...refused, refusal: null });
    expect(run([panel({ type: 'open-import', file })], refused).refusal).toBeNull();
  });

  it('forgets what was added when the next form opens, but not what can be undone', () => {
    const added = withChange(saving, saveExam, EMPTY_ORGANIZER);
    expect(run([open], added).message).toBeNull();
    const removed = withChange(startOrganizer(), { type: 'remove-entry', entry: exam }, saved);
    expect(run([open], removed).message).toMatchObject({ type: 'removed' });
  });

  it('shows the day of the first imported entry and how many there are', () => {
    const importing = run([panel({ type: 'open-import', file }), panel({ type: 'save-import' })]);
    const later = { ...exam, id: 'exam-2', date: day('2027-01-05') };
    expect(withImport(importing, [exam, later], true)).toMatchObject({
      panel: null,
      day: '2026-12-25',
      message: { type: 'imported', count: 2 },
    });
    expect(withImport(importing, [], false)).toMatchObject({
      panel: { step: { name: 'failed', added: 0 } },
      day: null,
      message: null,
    });
  });
});

describe('the form among the assessments', () => {
  const onForm = (action: Extract<OrganizerAction, { type: 'form' }>['action']) =>
    ({ type: 'form', action }) as const;
  const openNew = onForm({ type: 'open-entry', id: exam.id, date: exam.date });
  const openExam = onForm({ type: 'open-saved', entry: exam });
  const edited = { ...exam, note: 'fale' };
  const saveEdited: EntryChange = { type: 'save-entry', entry: edited };

  it.each([
    ['a new entry', openNew, EMPTY_ORGANIZER],
    ['a changed one', openExam, saved],
  ])('closes after it saved %s and leaves the rest of the state alone', (_name, open, before) => {
    const saving = run([type('stats ex'), open, onForm({ type: 'save-entry' })]);
    expect(withChange(saving, saveEdited, before)).toEqual({
      ...saving,
      form: null,
      message: { type: 'saved', entry: edited },
    });
  });

  it('keeps everything typed when saving fails, and can save it again', () => {
    const typed = onForm({ type: 'edit-entry', fields: { title: 'fale', time: '9:30' } });
    const saving = run([openExam, typed, onForm({ type: 'save-entry' })]);
    const failed = withFailedChange(saving, saveEdited);
    expect(failed).toEqual({ ...saving, form: { ...saving.form, step: { name: 'failed' } } });
    expect(run([onForm({ type: 'save-entry' })], failed).form).toEqual(saving.form);
  });

  it('never shows up on the calendar, whose file can stay open meanwhile', () => {
    const file = { id: 'file', fileName: 'a.txt', rows: [], unread: [] };
    const both = run([{ type: 'panel', action: { type: 'open-import', file } }, openExam]);
    expect(both).toMatchObject({ panel: { type: 'import' }, form: { id: exam.id } });
    expect(run([onForm({ type: 'close' })], both).panel).toBe(both.panel);
  });

  it('forgets the last save when it opens, with the next letter and on another screen', () => {
    const done = withChange(run([openExam, onForm({ type: 'save-entry' })]), saveEdited, saved);
    expect(run([openNew], done).message).toBeNull();
    expect(run([openExam], done).message).toBeNull();
    expect(run([type('s')], done).message).toBeNull();
    expect(leaveOrganizer(done).message).toBeNull();
    const removed = withChange(startOrganizer(), { type: 'remove-entry', entry: exam }, saved);
    expect(run([openNew], removed).message).toMatchObject({ type: 'removed' });
  });

  it('closes when its entry is deleted, but not with another one', () => {
    const open = run([openExam]);
    const remove = (entry: typeof exam) =>
      withChange(open, { type: 'remove-entry', entry }, saved).form;
    expect(remove(exam)).toBeNull();
    expect(remove({ ...exam, id: 'exam-2' })).toBe(open.form);
  });
});

it('follows today until a day is chosen', () => {
  expect(startOrganizer().day).toBeNull();
  const chosen = run([{ type: 'choose-day', day: day('2026-12-25') }]);
  expect(chosen.day).toBe('2026-12-25');
  expect(run([{ type: 'choose-day', day: null }], chosen).day).toBeNull();
});
