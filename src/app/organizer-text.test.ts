import { expect, it } from 'vitest';
import { type CivilDate, parseCivilDate } from '../domain/calendar/civil-date';
import { createEntry, type EntryDraft } from '../domain/organizer/entry';
import { recordReview } from '../domain/progress/card-progress';
import { EMPTY_TUTOR } from '../domain/tutor/thread';
import type { Locale } from '../i18n/translate';
import { studySubject } from '../testing/sample-study-set';
import { toRows } from './calendar-panel';
import {
  dayLabel,
  duplicateText,
  entryMeta,
  entryTitle,
  readingText,
  rowName,
  statusText,
} from './organizer-text';
import { agendaOf, reviewsByDay, viewOrganizer } from './organizer-view';

const NOW = new Date(2026, 11, 20, 12).getTime();
const DAY = 86_400_000;

function day(text: string): CivilDate {
  const date = parseCivilDate(text);
  if (date === null) throw new Error(`Expected a day: ${text}`);
  return date;
}

const TODAY = day('2026-12-20');
const subjects = [studySubject()];
const draft: EntryDraft = {
  subjectId: 'physics',
  kind: 'test',
  note: '',
  date: day('2026-12-25'),
  time: null,
  weight: 40,
};
const saved = {
  subjects,
  topics: [],
  progress: [],
  attempts: [],
  openTests: [],
  organizer: { entries: [createEntry(draft, 'a', NOW)], checks: [] },
  tutor: EMPTY_TUTOR,
  intakeDraft: null,
  locale: null,
  theme: null,
  singleKeys: null,
};

it('names an entry by its subject, or by the words of the student', () => {
  const title = (changes: Partial<EntryDraft>, locale: Locale = 'pl') =>
    entryTitle({ ...draft, ...changes }, subjects, locale);
  expect(title({})).toBe('Physics (pl): Kolokwium');
  expect(title({ note: 'II' }, 'en')).toBe('Physics: Test II');
  expect(title({ subjectId: null, kind: 'exam', note: 'historia' })).toBe('Historia: Egzamin');
  expect(title({ subjectId: null })).toBe('Kolokwium');
  expect(title({ subjectId: null, kind: 'deadline', note: 'oddać raport' })).toBe('Oddać raport');
  expect(title({ subjectId: 'gone' })).toBe('Kolokwium');
});

it('reads the typed line back with the date and the share of the grade', () => {
  expect(readingText(draft, subjects, TODAY, 'pl')).toBe(
    'Physics (pl): Kolokwium · Pt 25 gru · 40% oceny',
  );
  expect(readingText(draft, subjects, TODAY, 'en')).toBe(
    'Physics: Test · Fri 25 Dec · 40% of grade',
  );
});

it('describes an entry and its day in words', () => {
  const view = viewOrganizer(saved, NOW);
  const [assessment] = view.assessments;
  if (assessment === undefined) throw new Error('Expected an entry');
  expect(entryMeta(assessment, TODAY, 'pl')).toBe('Pt 25 gru · za 5 dni · 40% oceny');
  expect(statusText(assessment, 'pl')).toBe('Krytyczne · 0% opanowane');
  expect(dayLabel(agendaOf(draft.date, view), subjects, 'en')).toBe(
    'Friday, 25 December 2026. Physics: Test. Risk: Critical',
  );
  expect(dayLabel(agendaOf(TODAY, view), subjects, 'en')).toBe('Sunday, 20 December 2026');
});

it('says when the mastery is unknown or the date has passed', () => {
  const statusOf = (changes: Partial<EntryDraft>) => {
    const entries = [createEntry({ ...draft, ...changes }, 'a', NOW)];
    const [assessment] = viewOrganizer(
      { ...saved, organizer: { entries, checks: [] } },
      NOW,
    ).assessments;
    if (assessment === undefined) throw new Error('Expected an entry');
    return statusText(assessment, 'en');
  };
  expect(statusOf({ subjectId: null })).toMatch(/ · mastery unknown$/);
  expect(statusOf({ date: day('2026-12-19') })).toBe('The date has passed');
});

it('counts due cards on their local day and the overdue ones today', () => {
  const card = { subjectId: 'physics', cardId: 'topic:motion' };
  const reviewedAt = (at: number) => [recordReview(card, null, 'again', at)];
  expect([...reviewsByDay(subjects, reviewedAt(NOW), NOW)]).toEqual([['2026-12-21', 1]]);
  expect([...reviewsByDay(subjects, reviewedAt(NOW - 30 * DAY), NOW)]).toEqual([['2026-12-20', 1]]);
  const gone = [recordReview({ ...card, cardId: 'topic:gone' }, null, 'good', NOW)];
  expect(reviewsByDay(subjects, gone, NOW).size).toBe(0);
});

it('says what a duplicate repeats, with the year of the date', () => {
  const rows = toRows([{ number: 7, text: 'fizyka 25.12', draft }], 'file', () => 'row');
  const [row] = rows;
  if (row === undefined) throw new Error('Expected a row');
  const entry = createEntry(draft, 'a', NOW);
  const textOf = (duplicate: Parameters<typeof duplicateText>[0]) =>
    duplicateText(duplicate, rows, subjects, 'pl');
  expect(textOf({ match: 'exact', of: { type: 'saved', entry } })).toBe(
    'Już zapisane: Physics (pl): Kolokwium, Pt 25 gru 2026',
  );
  expect(textOf({ match: 'similar', of: { type: 'draft', index: 0 } })).toBe(
    'Podobne do linii 7: Physics (pl): Kolokwium, Pt 25 gru 2026',
  );
  expect(rowName(row, subjects, 'en')).toBe('Physics: Test, Fri 25 Dec 2026, line 7');
});
