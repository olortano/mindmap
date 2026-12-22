import { expect, it } from 'vitest';
import { parseCivilDate } from '../domain/calendar/civil-date';
import { focusAfter } from './calendar-focus';
import type { PanelAction } from './calendar-panel';
import { type OrganizerState, startOrganizer, updateOrganizer } from './organizer-state';

const date = parseCivilDate('2026-12-25');
if (date === null) throw new Error('Expected a day');
const openEntry: PanelAction = { type: 'open-entry', id: 'entry', date };
const openImport: PanelAction = {
  type: 'open-import',
  file: { id: 'file', fileName: 'a.txt', rows: [], unread: [] },
};
const after = (from: OrganizerState, action: PanelAction) =>
  updateOrganizer(from, { type: 'panel', action });
const calm = startOrganizer();
const form = after(calm, openEntry);
const preview = after(calm, openImport);

it('leads into the form with every clicked day, but not while the student types', () => {
  const title = { selectors: ['[data-action="entry-title"]'], isAsked: true };
  expect(focusAfter(calm, form)).toEqual(title);
  expect(focusAfter(form, after(form, openEntry))).toEqual(title);
  const typed = after(form, { type: 'edit-entry', fields: { title: 'F' } });
  expect(focusAfter(form, typed)).toBeNull();
});

it('leads to the preview of a file', () => {
  expect(focusAfter(form, preview)).toMatchObject({ isAsked: true });
  expect(focusAfter(preview, preview)).toBeNull();
});

it('brings a lost focus back to the chosen day, or to the button of a cancelled file', () => {
  const first = (move: ReturnType<typeof focusAfter>) => [move?.selectors[0], move?.isAsked];
  expect(first(focusAfter(form, calm))).toEqual(['[aria-selected="true"] > [data-day]', false]);
  expect(first(focusAfter(preview, calm))).toEqual(['[data-action="choose-text-file"]', false]);
  const imported: OrganizerState = { ...calm, message: { type: 'imported', count: 2 } };
  expect(first(focusAfter(preview, imported))[0]).toContain('data-day');
});

it('follows the question to the model from one button to the next', () => {
  const asking = after(preview, { type: 'ask-ai', requestId: 'a', lines: [1] });
  expect(focusAfter(preview, asking)?.selectors[0]).toContain('cancel-ai');
  const cancelled = after(asking, { type: 'cancel-ai' });
  expect(focusAfter(asking, cancelled)?.selectors[0]).toContain('read-with-ai');
});
