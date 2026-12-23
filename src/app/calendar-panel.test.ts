import { describe, expect, it } from 'vitest';
import { type CivilDate, parseCivilDate, parseClockTime } from '../domain/calendar/civil-date';
import { MAX_LINES_PER_REQUEST } from '../domain/organizer/ai-lines';
import type { ReadLine } from '../domain/organizer/dated-lines';
import {
  createEntry,
  type EntryDraft,
  type OrganizerEntry,
  withCompletion,
} from '../domain/organizer/entry';
import {
  type AiResult,
  afterImport,
  type CalendarPanel,
  checkRows,
  duplicateOfEntry,
  type EntryFields,
  type EntryPanel,
  type FormAction,
  type ImportPanel,
  linesForAi,
  type PanelAction,
  readEntry,
  submissionOf,
  toRows,
  updateForm,
  updatePanel,
} from './calendar-panel';

function day(text: string): CivilDate {
  const date = parseCivilDate(text);
  if (date === null) throw new Error(`Expected a day: ${text}`);
  return date;
}

const TODAY = day('2026-12-20');
const NOW = Date.UTC(2026, 11, 20, 12);

const run = (actions: readonly PanelAction[], from: CalendarPanel = null): CalendarPanel =>
  actions.reduce(updatePanel, from);

function entryAfter(actions: readonly PanelAction[], from: CalendarPanel = null): EntryPanel {
  const panel = run(actions, from);
  if (panel?.type !== 'entry') throw new Error('Expected the form');
  return panel;
}

function importAfter(actions: readonly PanelAction[], from: CalendarPanel = null): ImportPanel {
  const panel = run(actions, from);
  if (panel?.type !== 'import') throw new Error('Expected the preview');
  return panel;
}

const openOn = (date: string, id = 'new'): PanelAction => ({
  type: 'open-entry',
  id,
  date: day(date),
});

describe('the form of a new entry', () => {
  const filled = entryAfter([
    openOn('2026-12-25'),
    { type: 'edit-entry', fields: { title: 'Fale', subjectId: 'physics', kind: 'test' } },
  ]);

  it('opens with the date of the clicked day', () => {
    expect(entryAfter([openOn('2026-12-25')])).toMatchObject({
      fields: { title: '', subjectId: null, date: '2026-12-25' },
      step: { name: 'typing' },
    });
  });

  it('takes the date of another clicked day and keeps the rest, the id too', () => {
    const moved = entryAfter([openOn('2026-12-28', 'other')], filled);
    expect(moved.fields).toEqual({ ...filled.fields, date: '2026-12-28' });
    expect(moved.id).toBe(filled.id);
    expect(moved.focusRequests).toBeGreaterThan(filled.focusRequests);
  });

  it('forgets a refusal, a warning and a failure with the next edit', () => {
    const steps: PanelAction[] = [
      { type: 'reject-entry', problem: 'no-name' },
      { type: 'confirm-entry' },
    ];
    for (const step of steps) {
      const shown = entryAfter([step], filled);
      expect(shown.step.name).not.toBe('typing');
      const edited = entryAfter([{ type: 'edit-entry', fields: { title: 'Fale II' } }], shown);
      expect(edited.step.name).toBe('typing');
      expect(entryAfter([openOn('2026-12-28')], shown).step.name).toBe('typing');
    }
  });

  it('changes nothing while it is being saved', () => {
    const saving = entryAfter([{ type: 'save-entry' }], filled);
    const actions: PanelAction[] = [
      openOn('2026-12-28'),
      { type: 'edit-entry', fields: { title: 'x' } },
      { type: 'open-import', file: { id: 'f', fileName: 'a.txt', rows: [], unread: [] } },
      { type: 'close' },
    ];
    for (const action of actions) expect(run([action], saving)).toBe(saving);
  });

  it('needs a real day, and something that names the entry', () => {
    const blank: EntryFields = {
      title: '  ',
      subjectId: null,
      kind: 'deadline',
      date: '2026-12-25',
      time: '',
      weight: null,
    };
    expect(readEntry({ ...blank, date: '' })).toEqual({ ok: false, problem: 'no-date' });
    expect(readEntry({ ...blank, date: '2026-02-30' })).toEqual({ ok: false, problem: 'no-date' });
    expect(readEntry(blank)).toEqual({ ok: false, problem: 'no-name' });
    for (const named of [
      { title: 'Raport' },
      { subjectId: 'physics' },
      { kind: 'exam' },
    ] as const) {
      expect(readEntry({ ...blank, ...named }).ok).toBe(true);
    }
  });

  it('becomes an entry without an hour and with the usual share of the grade', () => {
    const { fields } = entryAfter(
      [{ type: 'edit-entry', fields: { title: '  Fale   i optyka ' } }],
      filled,
    );
    expect(readEntry(fields)).toEqual({
      ok: true,
      draft: {
        subjectId: 'physics',
        kind: 'test',
        note: 'Fale i optyka',
        date: '2026-12-25',
        time: null,
        weight: 40,
      },
    });
  });

  it('knows what it repeats', () => {
    const reading = readEntry(filled.fields);
    if (!reading.ok) throw new Error('Expected an entry');
    const saved = [createEntry(reading.draft, 'saved', NOW)];
    const duplicateWith = (fields: Partial<EntryFields>) =>
      duplicateOfEntry({ id: filled.id, fields: { ...filled.fields, ...fields } }, saved);
    expect(duplicateWith({})).toMatchObject({ match: 'exact' });
    expect(duplicateWith({ title: 'fale' })).not.toBeNull();
    expect(duplicateWith({ date: '2027-01-20' })).toBeNull();
    expect(duplicateWith({ date: '' })).toBeNull();
  });
});

describe('the form among the assessments', () => {
  const exam: OrganizerEntry = withCompletion(
    createEntry(
      {
        subjectId: 'physics',
        kind: 'exam',
        note: 'fale',
        date: day('2026-12-25'),
        time: null,
        weight: 45,
      },
      'exam',
      NOW,
    ),
    true,
    NOW,
  );
  const other: OrganizerEntry = { ...exam, id: 'other', note: 'optyka', isCompleted: false };
  const saved = [exam, other];

  function formAfter(actions: readonly FormAction[], from: EntryPanel | null = null): EntryPanel {
    const form = actions.reduce(updateForm, from);
    if (form === null) throw new Error('Expected the form');
    return form;
  }
  const edit = (fields: Partial<EntryFields>): FormAction => ({ type: 'edit-entry', fields });
  const openNew: FormAction = { type: 'open-entry', id: 'new', date: TODAY };
  const openExam: FormAction = { type: 'open-saved', entry: exam };
  const blank = formAfter([openNew]);

  it('takes the usual share of the grade from the kind until the student types one', () => {
    const weightAfter = (...actions: FormAction[]) => {
      const reading = readEntry(formAfter(actions, blank).fields);
      return reading.ok ? reading.draft.weight : reading.problem;
    };
    expect(weightAfter()).toBe(60);
    expect(weightAfter(edit({ kind: 'project' }))).toBe(30);
    expect(weightAfter(edit({ weight: '25' }), edit({ kind: 'project' }))).toBe(25);
  });

  it.each([
    ['1', 1],
    [' 100 ', 100],
    ['30%', 30],
    ['0', 'bad-weight'],
    ['101', 'bad-weight'],
    ['33,3', 'bad-weight'],
    ['-5', 'bad-weight'],
    ['dużo', 'bad-weight'],
    ['', 'bad-weight'],
  ])('reads the share of the grade "%s" as %s', (weight, expected) => {
    const reading = readEntry({ ...blank.fields, weight });
    expect(reading.ok ? reading.draft.weight : reading.problem).toBe(expected);
  });

  it.each([
    ['', null],
    ['  ', null],
    ['10:00', '10:00'],
    [' 9:30 ', '09:30'],
    ['24:00', 'bad-time'],
    ['10:60', 'bad-time'],
    ['10', 'bad-time'],
    ['rano', 'bad-time'],
  ])('reads the hour "%s" as %s', (time, expected) => {
    const reading = readEntry({ ...blank.fields, time });
    expect(reading.ok ? reading.draft.time : reading.problem).toBe(expected);
  });

  it('opens filled from an entry, whose share of the grade does not follow another kind', () => {
    expect(
      formAfter([{ type: 'open-saved', entry: { ...exam, time: parseClockTime('09:30') } }]),
    ).toMatchObject({
      id: 'exam',
      fields: {
        title: 'fale',
        subjectId: 'physics',
        kind: 'exam',
        date: '2026-12-25',
        time: '09:30',
        weight: '45',
      },
    });
    const moved = readEntry(formAfter([openExam, edit({ kind: 'project' })]).fields);
    expect(moved).toMatchObject({ ok: true, draft: { kind: 'project', time: null, weight: 45 } });
  });

  it('keeps what is typed when it is asked for again, but not for another entry', () => {
    const typed = formAfter([edit({ title: 'Raport' })], blank);
    const again = formAfter([openNew], typed);
    expect(again.fields).toEqual(typed.fields);
    expect(again.focusRequests).toBeGreaterThan(typed.focusRequests);
    expect(formAfter([openExam], typed)).toMatchObject({ id: 'exam', fields: { title: 'fale' } });
    expect(formAfter([openNew], formAfter([openExam])).fields).toEqual(blank.fields);
  });

  it('changes nothing while it is being saved', () => {
    const saving = formAfter([{ type: 'save-entry' }], blank);
    for (const action of [openNew, openExam, edit({ title: 'x' }), { type: 'close' }] as const) {
      expect(updateForm(saving, action)).toBe(saving);
    }
  });

  it('adds an entry under its own id, and changes a saved one as it is now', () => {
    expect(submissionOf(formAfter([edit({ title: 'Raport' })], blank), saved, NOW)).toEqual({
      type: 'save-entry',
      entry: {
        id: 'new',
        subjectId: null,
        kind: 'exam',
        note: 'Raport',
        date: '2026-12-20',
        time: null,
        weight: 60,
        isCompleted: false,
        updatedAt: NOW,
      },
    });
    const form = formAfter([openExam, edit({ subjectId: null })]);
    const reopened = withCompletion(exam, false, NOW + 10);
    expect(submissionOf(form, [reopened, other], NOW + 5)).toEqual({
      type: 'save-entry',
      entry: { ...exam, subjectId: null, isCompleted: false, updatedAt: reopened.updatedAt + 1 },
    });
  });

  it('keeps the subject that is no longer in the app when nobody chose another', () => {
    const orphan = { ...exam, subjectId: 'gone' };
    const form = formAfter([{ type: 'open-saved', entry: orphan }, edit({ title: 'Fale II' })]);
    expect(submissionOf(form, [orphan], NOW)).toMatchObject({
      entry: { subjectId: 'gone', note: 'Fale II' },
    });
  });

  it('asks before it repeats another entry, but never takes an entry for its own copy', () => {
    expect(submissionOf(formAfter([openExam]), saved, NOW)).toMatchObject({ type: 'save-entry' });
    const repeated = formAfter([openExam, edit({ title: 'Optyka' })]);
    expect(submissionOf(repeated, saved, NOW)).toEqual({ type: 'confirm-entry' });
    const confirmed = formAfter([{ type: 'confirm-entry' }], repeated);
    expect(submissionOf(confirmed, saved, NOW)).toMatchObject({
      type: 'save-entry',
      entry: { id: 'exam', note: 'Optyka' },
    });
  });

  it('says what is wrong instead of saving', () => {
    const form = formAfter([openExam, edit({ time: '25:00' })]);
    expect(submissionOf(form, saved, NOW)).toEqual({ type: 'reject-entry', problem: 'bad-time' });
  });
});

const line = (number: number, changes: Partial<EntryDraft> = {}): ReadLine => ({
  number,
  text: `line ${number}`,
  draft: {
    subjectId: 'physics',
    kind: 'exam',
    note: 'fale',
    date: day('2026-12-25'),
    time: null,
    weight: 60,
    ...changes,
  },
});
const rowsOf = (lines: readonly ReadLine[], source: 'file' | 'ai' = 'file') => {
  let count = 0;
  return toRows(lines, source, () => {
    count += 1;
    return `${source}-${count}`;
  });
};
const unreadLine = (number: number) =>
  ({ number, text: `line ${number}`, problem: 'no-date' }) as const;

const twice = [line(1), line(2), line(3, { note: 'optyka', date: day('2027-01-10') })];
const preview = importAfter([
  {
    type: 'open-import',
    file: {
      id: 'file',
      fileName: 'a.txt',
      rows: rowsOf(twice),
      unread: [unreadLine(4), unreadLine(5)],
    },
  },
]);
const checkedIn = ({ rows }: ImportPanel, saved = [] as Parameters<typeof checkRows>[1]) =>
  checkRows(rows, saved, TODAY).map(({ isChecked }) => isChecked);

describe('the preview of a file', () => {
  it('leaves out what repeats a line or a saved entry, unless the student wants it', () => {
    expect(checkedIn(preview)).toEqual([true, false, true]);
    const saved = [
      createEntry(line(3, { note: 'Optyka', date: day('2027-01-10') }).draft, 's', NOW),
    ];
    expect(checkedIn(preview, saved)).toEqual([true, false, false]);
    const wanted = importAfter([{ type: 'choose-row', id: 'file-2', isChosen: true }], preview);
    expect(checkedIn(wanted)).toEqual([true, true, true]);
    expect(checkRows(wanted.rows, [], TODAY)[1]?.duplicate).not.toBeNull();
  });

  it('leaves out what has passed, but not what is today', () => {
    const dates = ['2026-12-19', '2026-12-20'].map((date, index) =>
      line(index + 1, { note: `n${index}`, date: day(date) }),
    );
    const checked = checkRows(rowsOf(dates), [], TODAY);
    expect(checked.map(({ isPast, isChecked }) => [isPast, isChecked])).toEqual([
      [true, false],
      [false, true],
    ]);
  });

  it('looks for duplicates again after a subject was changed', () => {
    const subjectOf = (subjectId: string | null): PanelAction => ({
      type: 'choose-subject',
      id: 'file-2',
      subjectId,
    });
    const changed = importAfter([subjectOf('astronomy')], preview);
    expect(checkRows(changed.rows, [], TODAY)[1]).toMatchObject({
      duplicate: null,
      isChecked: true,
      row: { draft: { subjectId: 'astronomy' } },
    });
    expect(checkedIn(importAfter([subjectOf('physics')], changed))).toEqual([true, false, true]);
  });

  it('keeps only what could not be saved, with the same ids for another try', () => {
    const saving = importAfter([{ type: 'save-import' }], preview);
    const [first] = saving.rows;
    if (first === undefined) throw new Error('Expected a row');
    const added = [createEntry(first.draft, first.id, NOW)];
    const failed = afterImport(saving, added, false) as ImportPanel;
    expect(failed.step).toEqual({ name: 'failed', added: 1 });
    expect(failed.rows.map(({ id }) => id)).toEqual(['file-2', 'file-3']);
    expect(checkedIn(failed, added)).toEqual([false, true]);
    expect(afterImport(saving, added, true)).toBeNull();
  });

  it('gives way to another file', () => {
    const file = { id: 'next', fileName: 'b.txt', rows: [], unread: [] };
    expect(run([{ type: 'open-import', file }], preview)).toMatchObject({ ...file, triedByAi: [] });
  });
});

describe('the lines for the model', () => {
  const ask = (requestId: string, lines = [4, 5]): PanelAction => ({
    type: 'ask-ai',
    requestId,
    lines,
  });
  const end = (requestId: string, result: AiResult): PanelAction => ({
    type: 'ai-ended',
    requestId,
    result,
  });
  const answer: AiResult = { type: 'read', rows: rowsOf([line(5, { note: 'nowe' })], 'ai') };

  it('become rows at the end, and the rest stays unread', () => {
    const read = importAfter([ask('a'), end('a', answer)], preview);
    expect(read.rows.map(({ number, source }) => [number, source])).toEqual([
      [1, 'file'],
      [2, 'file'],
      [3, 'file'],
      [5, 'ai'],
    ]);
    expect(read.unread.map(({ number }) => number)).toEqual([4]);
    expect(read.ai).toEqual({ name: 'done', count: 1 });
  });

  it('ignore an answer that comes after Cancel, after the next question or after another file', () => {
    const late = end('a', answer);
    const file = { id: 'next', fileName: 'b.txt', rows: [], unread: [unreadLine(5)] };
    const moments = [
      importAfter([ask('a'), { type: 'cancel-ai' }], preview),
      importAfter([ask('a'), { type: 'cancel-ai' }, ask('b')], preview),
      importAfter([ask('a'), { type: 'open-import', file }], preview),
      importAfter([ask('a'), { type: 'save-import' }], preview),
    ];
    for (const panel of moments) expect(run([late], panel)).toBe(panel);
    expect(run([ask('a'), { type: 'close' }, late], preview)).toBeNull();
  });

  it('stay unread after a failure, which says what happened', () => {
    const failed = importAfter([ask('a'), end('a', { type: 'failed', code: 'timeout' })], preview);
    expect(failed).toMatchObject({ ai: { name: 'failed', code: 'timeout' } });
    expect(failed.unread).toEqual(preview.unread);
    const unusable = importAfter([ask('a'), end('a', { type: 'unusable' })], preview);
    expect(unusable.ai).toEqual({ name: 'unusable' });
    const cancelled = [ask('a'), end('a', { type: 'failed', code: 'cancelled' })];
    expect(importAfter(cancelled, preview).ai).toEqual({ name: 'idle' });
  });

  it('go out in parts, and those the model could not read come last', () => {
    const unread = Array.from({ length: MAX_LINES_PER_REQUEST + 2 }, (_, index) =>
      unreadLine(index + 1),
    );
    const long: ImportPanel = { ...preview, unread };
    const numbers = (panel: ImportPanel) => linesForAi(panel).map(({ number }) => number);
    expect(numbers(long)).toEqual(unread.slice(0, MAX_LINES_PER_REQUEST).map((l) => l.number));
    const nothing: AiResult = { type: 'read', rows: [] };
    const tried = importAfter([ask('a', numbers(long)), end('a', nothing)], long);
    expect(numbers(tried)).toEqual([MAX_LINES_PER_REQUEST + 1, MAX_LINES_PER_REQUEST + 2]);
    const all = importAfter([ask('b', numbers(tried)), end('b', nothing)], tried);
    expect(numbers(all)).toEqual(numbers(long));
  });
});
