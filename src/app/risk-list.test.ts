import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { CivilDate, ClockTime } from '../domain/calendar/civil-date';
import { createEntry, type EntryDraft, type OrganizerEntry } from '../domain/organizer/entry';
import { assessmentsOf } from '../domain/organizer/plan';
import type { Locale } from '../i18n/translate';
import { sampleSubject } from '../testing/sample-subject';
import { type EntryPanel, type FormAction, updateForm } from './calendar-panel';
import type { OrganizerMessage } from './organizer-state';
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

interface Shown {
  readonly form?: EntryPanel | null;
  readonly message?: OrganizerMessage | null;
}

function show(
  entries: readonly OrganizerEntry[],
  locale: Locale = 'pl',
  { form = null, message = null }: Shown = {},
): string {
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
      message,
      removed: null,
      form,
      controls: { onForm: ignore, openNew: ignore, submit: ignore },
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
  expect(html).toContain('aria-label="Edytuj: Prawo pracy: Egzamin pisemny"');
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

const formAfter = (...actions: readonly FormAction[]) =>
  actions.reduce<EntryPanel | null>(updateForm, null);
const openNew: FormAction = { type: 'open-entry', id: 'new', date: exam.date };
const editing = (saved: OrganizerEntry): FormAction => ({ type: 'open-saved', entry: saved });

const formIn = (html: string) => /<form.*?<\/form>/s.exec(html)?.[0] ?? 'none';
const tagOf = (html: string, action: string) =>
  new RegExp(`<[^>]*data-action="${action}"[^>]*>`).exec(html)?.[0] ?? 'none';
const typedIn = (html: string, action: string) =>
  /value="([^"]*)"/.exec(tagOf(html, action))?.[1] ?? 'none';
const chosenIn = (html: string) =>
  [...html.matchAll(/<option[^>]*selected=""[^>]*>(.*?)<\/option>/g)].map(([, name]) => name);
const textOfAction = (html: string, action: string) =>
  new RegExp(`data-action="${action}"[^>]*>(.*?)</button>`, 's').exec(html)?.[1] ?? 'none';

it('offers a new entry above the list, also when there is none', () => {
  for (const entries of [[], [exam]]) {
    const html = show(entries);
    expect(textOfAction(html, 'add-assessment')).toBe('+ Dodaj zaliczenie');
    expect(html).not.toContain('<form');
    const open = show(entries, 'pl', { form: formAfter(openNew) });
    expect(open.indexOf('<form')).toBeGreaterThan(open.indexOf('data-action="add-assessment"'));
    expect(open.split('<table')[0]).toContain('<form');
    expect(textOf(formIn(open))).toContain('Nowe zaliczenie');
    expect(textOfAction(open, 'save-assessment')).toBe('Dodaj');
  }
});

it('offers every kind and subject, and shows the share of the grade that the kind has', () => {
  const form = formIn(show([], 'pl', { form: formAfter(openNew) }));
  expect([...form.matchAll(/<option[^>]*>(.*?)<\/option>/g)].map(([, name]) => name)).toEqual([
    ...['Bez przedmiotu', 'Prawo pracy', 'Projektowanie usług'],
    ...['Egzamin', 'Zaliczenie', 'Kolokwium', 'Wejściówka', 'Projekt', 'Termin'],
  ]);
  expect(chosenIn(form)).toEqual(['Bez przedmiotu', 'Egzamin']);
  expect(typedIn(form, 'entry-date')).toBe('2026-02-01');
  expect(typedIn(form, 'entry-weight')).toBe('60');
  const project: FormAction = { type: 'edit-entry', fields: { kind: 'project' } };
  const changed = show([], 'pl', { form: formAfter(openNew, project) });
  expect(typedIn(changed, 'entry-weight')).toBe('30');
});

it('has an edit button before the delete button in every row, the completed ones too', () => {
  const html = show([exam, { ...project, isCompleted: true }]);
  const actions = [...html.matchAll(/data-action="(edit-entry|remove-entry)"/g)];
  expect(actions.map(([, action]) => action)).toEqual([
    'edit-entry',
    'remove-entry',
    'edit-entry',
    'remove-entry',
  ]);
});

it('edits an entry in its own cell and leaves the opposite one empty', () => {
  const written = entry('project', 2, {
    subjectId: 'design',
    kind: 'project',
    note: 'plakat',
    time: '09:30' as ClockTime,
    weight: 35,
  });
  const html = show([exam, written], 'pl', { form: formAfter(editing(written)) });
  const cells = [...html.matchAll(/<td data-column="(\w+)">(.*?)<\/td>/gs)].map(
    ([, , cell]) => cell,
  );
  expect(cells.map((cell) => cell?.includes('<form'))).toEqual([false, false, false, true]);
  expect(cells[2]).toBe('');
  expect(cells[3]).toMatch(/^<ul class="rows"><li [^>]*data-entry-id="project"[^>]*><form/);
  expect(cells[3]).not.toContain('data-action="remove-entry"');

  const form = formIn(html);
  expect(textOf(form)).toContain('Edytuj zaliczenie');
  expect(textOfAction(form, 'save-assessment')).toBe('Zapisz');
  expect(chosenIn(form)).toEqual(['Projektowanie usług', 'Projekt']);
  const typed = ['entry-title', 'entry-date', 'entry-time', 'entry-weight'].map((action) =>
    typedIn(form, action),
  );
  expect(typed).toEqual(['plakat', '2026-02-02', '09:30', '35']);
});

it('opens the completed entries when the form of one of them is still open', () => {
  const done = { ...exam, isCompleted: true };
  const html = show([done], 'pl', { form: formAfter(editing(done)) });
  expect(html).toMatch(/<details[^>]* open=""/);
  expect(show([done])).not.toMatch(/<details[^>]* open=""/);
});

it('shows an entry whose subject is gone as one without a subject', () => {
  const form = formIn(show([dropped], 'pl', { form: formAfter(editing(dropped)) }));
  expect(chosenIn(form)).toEqual(['Bez przedmiotu', 'Projekt']);
});

it.each([
  ['no-date', 'entry-date', 'Brakuje dnia.'],
  ['bad-time', 'entry-time', 'Wpisz jedną godzinę, od 0:00 do 23:59.'],
  ['bad-weight', 'entry-weight', 'Część oceny to jedna liczba całkowita od 1% do 100%.'],
] as const)('marks the field of the problem %s and says what is wrong', (problem, field, text) => {
  const form = formIn(
    show([exam], 'pl', { form: formAfter(editing(exam), { type: 'reject-entry', problem }) }),
  );
  expect(textOf(form)).toContain(text);
  const invalid = ['entry-title', 'entry-date', 'entry-time', 'entry-weight'].filter((action) =>
    tagOf(form, action).includes('aria-invalid="true"'),
  );
  expect(invalid).toEqual([field]);
});

it('asks for a second press before it repeats another entry, and says when saving failed', () => {
  const copy = { ...exam, id: 'copy' };
  const confirming = formAfter(editing(copy), { type: 'confirm-entry' });
  const warned = formIn(show([exam, copy], 'pl', { form: confirming }));
  expect(warned).toContain('data-duplicate="exact"');
  expect(textOfAction(warned, 'save-assessment')).toBe('Zapisz mimo to');
  const failing = formAfter(editing(exam));
  const failed = show([exam], 'pl', { form: failing && { ...failing, step: { name: 'failed' } } });
  expect(textOf(formIn(failed))).toContain('Nie udało się zapisać zmian. Spróbuj jeszcze raz.');
});

it('says what was saved', () => {
  const html = show([exam], 'pl', { message: { type: 'saved', entry: exam } });
  const saved = /<p [^>]*data-message="saved">.*?<\/p>/.exec(html)?.[0] ?? 'none';
  expect(textOf(saved)).toBe('✓ Zapisano: Prawo pracy: Egzamin pisemny');
});
