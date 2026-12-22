import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { CivilDate } from '../domain/calendar/civil-date';
import { createEntry, EMPTY_ORGANIZER, type OrganizerEntry } from '../domain/organizer/entry';
import { EMPTY_TUTOR } from '../domain/tutor/thread';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { studySubject } from '../testing/sample-study-set';
import { updateApp } from './app-state';
import { viewOrganizer } from './organizer-view';
import { Sidebar } from './Sidebar';
import type { SavedData } from './session';

const NOW = Date.UTC(2026, 0, 5, 12);
const subject = studySubject();
const exam = createEntry(
  {
    subjectId: subject.id,
    kind: 'exam',
    note: '',
    date: '2026-01-07' as CivilDate,
    time: null,
    weight: 60,
  },
  'exam',
  0,
);

function show(entries: readonly OrganizerEntry[], subjects = [subject]): string {
  const saved: SavedData = {
    subjects,
    progress: [],
    attempts: [],
    organizer: { ...EMPTY_ORGANIZER, entries },
    tutor: EMPTY_TUTOR,
    intakeDraft: null,
    locale: null,
    theme: null,
    singleKeys: null,
  };
  const session = { database: inMemoryDatabase(), saved };
  const state = updateApp({ status: 'opening' }, { type: 'opened', session });
  if (state.status !== 'ready') throw new Error('Expected the app to be ready');
  const view = viewOrganizer(saved, NOW);
  return renderToStaticMarkup(
    createElement(Sidebar, { locale: 'pl', state, view, onChoose: () => undefined }),
  );
}

it('counts the open tasks and the urgent assessments, and marks the subject', () => {
  const html = show([exam]);
  expect(html).toContain('data-badge="today"');
  expect(html).toMatch(/data-badge="assessments"><span aria-hidden="true">1</);
  expect(html).toContain('data-due-risk="high"');
});

it('shows no badge for zero and no mark for a subject without anything urgent', () => {
  const html = show([]);
  expect(html).toContain(`data-subject-id="${subject.id}"`);
  expect(html).not.toContain('data-badge');
  expect(html).not.toContain('data-due-risk');
});

it('offers to add material when there is no subject yet', () => {
  const html = show([], []);
  expect(html).not.toContain('data-subject-id');
  expect(html).toContain('Nie masz jeszcze');
});
