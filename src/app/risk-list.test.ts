import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { CivilDate } from '../domain/calendar/civil-date';
import { createEntry, type EntryDraft, type OrganizerEntry } from '../domain/organizer/entry';
import { assessmentsOf } from '../domain/organizer/plan';
import type { Locale } from '../i18n/translate';
import { sampleSubject } from '../testing/sample-subject';
import { RiskList } from './RiskList';
import { momentOf } from './when';

const titled = (id: string, pl: string, en: string) => ({
  ...sampleSubject(id),
  title: { pl, en },
});
const subjects = [
  titled('law', 'Prawo pracy', 'Labor law'),
  titled('design', 'Projektowanie usług', 'Service design'),
];
const NOW = Date.UTC(2026, 0, 5, 12);
const ignore = () => undefined;

const entry = (id: string, day: number, draft: Partial<EntryDraft>): OrganizerEntry =>
  createEntry(
    {
      subjectId: 'law',
      kind: 'exam',
      note: '',
      date: `2026-02-0${day}` as CivilDate,
      time: null,
      weight: 60,
      ...draft,
    },
    id,
    0,
  );

const exam = entry('exam', 1, { note: 'pisemny' });
const project = entry('project', 2, { subjectId: 'design', kind: 'project' });
const marketing = entry('marketing', 3, {
  subjectId: null,
  note: 'Strategie marketingu internetowego',
});
const dropped = entry('dropped', 4, { subjectId: 'gone', kind: 'project', note: 'plakat' });

function show(entries: readonly OrganizerEntry[], locale: Locale = 'pl'): string {
  const { date, time } = momentOf(NOW);
  return renderToStaticMarkup(
    createElement(RiskList, {
      locale,
      subjects,
      view: {
        today: date,
        assessments: assessmentsOf(entries, subjects, [], { date, time }),
        outlook: null,
        reviews: new Map(),
      },
      message: null,
      removed: null,
      onComplete: ignore,
      onRemove: ignore,
      onRestore: ignore,
    }),
  );
}

interface ShownRow {
  readonly heading: string;
  readonly exams: readonly string[];
  readonly projects: readonly string[];
}

const textOf = (html: string) => html.replace(/<[^>]*>/g, '');
const titlesIn = (html: string) =>
  [...html.matchAll(/<p class="row-title">(.*?)<\/p>/g)].map(([, title]) => title ?? '');

/** The rows of the table with their headings and the titles in each cell. */
function rowsOf(html: string): readonly ShownRow[] {
  return [...html.matchAll(/<tbody.*?<\/tbody>/gs)].map(([body]) => {
    const cells = [...body.matchAll(/<td data-column="(\w+)">(.*?)<\/td>/gs)];
    expect(cells.map(([, column]) => column)).toEqual(['exams', 'projects']);
    const [exams = '', projects = ''] = cells.map(([, , content]) => content ?? '');
    for (const cell of [exams, projects]) {
      if (titlesIn(cell).length === 0) expect(cell).toBe('');
    }
    return {
      heading: textOf(/<th colSpan="2" scope="rowgroup">.*?<\/th>/s.exec(body)?.[0] ?? 'none'),
      exams: titlesIn(exams),
      projects: titlesIn(projects),
    };
  });
}

it('shows one row per subject and leaves the cell opposite a lone entry empty', () => {
  const html = show([exam, project]);
  expect([...html.matchAll(/<th scope="col">(.*?)<\/th>/g)].map(([, name]) => name)).toEqual([
    'Egzaminy',
    'Projekty grupowe',
  ]);
  expect(rowsOf(html)).toEqual([
    { heading: 'Prawo pracy', exams: ['Egzamin pisemny'], projects: [] },
    { heading: 'Projektowanie usług', exams: [], projects: ['Projekt'] },
  ]);
});

it('names the columns and subjects in English too', () => {
  const html = show([exam, project, marketing], 'en');
  expect(html).toContain('<th scope="col">Exams</th><th scope="col">Group projects</th>');
  expect(rowsOf(html).map(({ heading }) => heading)).toEqual([
    'Labor law',
    'Service design',
    'No subject',
  ]);
});

it('keeps entries whose subject is missing or unknown in one row, under their own names', () => {
  expect(rowsOf(show([marketing, dropped, exam]))).toEqual([
    { heading: 'Prawo pracy', exams: ['Egzamin pisemny'], projects: [] },
    {
      heading: 'Bez przedmiotu',
      exams: ['Strategie marketingu internetowego: Egzamin'],
      projects: ['Plakat: Projekt'],
    },
  ]);
});

it('names the controls of an entry with its subject, which the entry itself leaves out', () => {
  const html = show([exam]);
  expect(html).toContain('aria-label="Zrobione: Prawo pracy: Egzamin pisemny"');
  expect(html).toContain('aria-label="Usuń: Prawo pracy: Egzamin pisemny"');
});

it('keeps completed entries in the same columns, apart from the open ones', () => {
  const html = show([exam, { ...project, isCompleted: true }]);
  const [open = '', completed = ''] = html.split('<details');
  expect(rowsOf(open).map(({ heading }) => heading)).toEqual(['Prawo pracy']);
  expect(completed).toContain('Zakończone (1)');
  expect(rowsOf(completed)).toEqual([
    { heading: 'Projektowanie usług', exams: [], projects: ['Projekt'] },
  ]);
});

it('has no table when nothing is planned', () => {
  const html = show([]);
  expect(html).not.toContain('<table');
  expect(html).toContain('Nie masz teraz żadnych terminów.');
});
