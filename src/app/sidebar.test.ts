import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CivilDate } from '../domain/calendar/civil-date';
import { createEntry, EMPTY_ORGANIZER, type OrganizerEntry } from '../domain/organizer/entry';
import { EMPTY_TUTOR } from '../domain/tutor/thread';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { studySubject } from '../testing/sample-study-set';
import { sampleSubject } from '../testing/sample-subject';
import { updateApp } from './app-state';
import { viewOrganizer } from './organizer-view';
import { Sidebar } from './Sidebar';
import { subjectRows } from './sections';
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
    topics: [],
    progress: [],
    attempts: [],
    openTests: [],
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

it('starts with the assessments and the calendar, then the subjects from 3 on', () => {
  const html = show([]);
  const rows = [...html.matchAll(/data-action="(go-[a-z]+)"[^>]*aria-keyshortcuts="Meta\+(\d)/g)];
  expect(rows.map(([, action, digit]) => [action, digit])).toEqual([
    ['go-assessments', '1'],
    ['go-calendar', '2'],
  ]);
  expect(html).toMatch(/data-subject-id[^>]*aria-keyshortcuts="Meta\+3 /);
  expect(html).toMatch(/data-action="go-assessments"[^>]*aria-current="page"/);
});

it('counts the urgent assessments and marks the subject', () => {
  const html = show([exam]);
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
  expect(html).not.toContain('data-action="filter-subjects"');
});

it('has a field that filters the subjects, and nothing to clear or to say while it is empty', () => {
  const html = show([]);
  expect(html).toMatch(/<input[^>]*data-action="filter-subjects"[^>]*aria-label="[^"]+"/);
  expect(html).toContain('<div role="status"></div>');
  expect(html).not.toContain('data-action="clear-subject-filter"');
});

describe('the subject filter', () => {
  const titled = (id: string, pl: string, en: string) =>
    studySubject({ ...sampleSubject(id), title: { pl, en } });
  const all = [
    titled('medicine', 'Medycyna sądowa', 'Forensic medicine'),
    titled('logic', 'Żółta logika', 'Yellow logic'),
    titled('law', 'Prawo Łodzi', 'City law'),
    ...['d', 'e', 'f', 'g', 'h'].map((id) => titled(id, `Kurs ${id}`, `Course ${id}`)),
  ];
  const found = (query: string) => subjectRows(all, query).map(({ subject: { id } }) => id);

  it.each([
    ['sadowa', 'medicine'],
    ['SĄDOWA', 'medicine'],
    ['zolta', 'logic'],
    ['żółta', 'logic'],
    ['lodzi', 'law'],
    ['Łódz', 'law'],
    ['  forensic ', 'medicine'],
    ['medycyna sad', 'medicine'],
    ['law city', 'law'],
  ])('finds "%s" in either language, whatever the case, the accents and the order', (query, id) => {
    expect(found(query)).toEqual([id]);
  });

  it('shows everything for a blank query and nothing when a word is missing', () => {
    expect(found('')).toHaveLength(all.length);
    expect(found('   ')).toHaveLength(all.length);
    expect(found('medycyna logika')).toEqual([]);
  });

  it('leaves each subject the digit that its key opens', () => {
    expect(subjectRows(all, '').map(({ digit }) => digit)).toEqual([
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      null,
    ]);
    expect(subjectRows(all, 'lodzi')).toEqual([{ subject: all[2], digit: '5' }]);
  });
});
