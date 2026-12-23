import { expect, it } from 'vitest';
import { parseCivilDate } from '../domain/calendar/civil-date';
import { createEntry } from '../domain/organizer/entry';
import { focusAfter } from './assessments-focus';
import type { FormAction } from './calendar-panel';
import { type OrganizerState, startOrganizer, updateOrganizer } from './organizer-state';

const date = parseCivilDate('2026-12-25');
if (date === null) throw new Error('Expected a day');
const exam = createEntry(
  { subjectId: null, kind: 'exam', note: 'fale', date, time: null, weight: 60 },
  'exam',
  0,
);
const openNew: FormAction = { type: 'open-entry', id: 'new', date };
const openExam: FormAction = { type: 'open-saved', entry: exam };
const after = (from: OrganizerState, action: FormAction) =>
  updateOrganizer(from, { type: 'form', action });
const calm = startOrganizer();
const adding = after(calm, openNew);
const editing = after(calm, openExam);

it('leads to the title of a form that opens, takes over another or is asked for again', () => {
  const title = { selectors: ['[data-action="entry-title"]'], isAsked: true };
  expect(focusAfter(calm, adding)).toEqual(title);
  expect(focusAfter(calm, editing)).toEqual(title);
  expect(focusAfter(adding, after(adding, openExam))).toEqual(title);
  expect(focusAfter(adding, after(adding, openNew))).toEqual(title);
});

it('stays where the student types', () => {
  expect(focusAfter(editing, after(editing, { type: 'edit-entry', fields: {} }))).toBeNull();
  expect(focusAfter(editing, after(editing, { type: 'confirm-entry' }))).toBeNull();
  expect(focusAfter(calm, calm)).toBeNull();
});

it('brings a lost focus back to the entry, or to the button for a new one', () => {
  expect(focusAfter(editing, after(editing, { type: 'close' }))).toEqual({
    selectors: [
      '[data-entry-id="exam"] [data-action="edit-entry"]',
      '[data-action="add-assessment"]',
    ],
    isAsked: false,
  });
});
