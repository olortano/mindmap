import { expect, it } from 'vitest';
import type { CivilDate } from '../domain/calendar/civil-date';
import {
  createEntry,
  ENTRY_KINDS,
  type EntryKind,
  type OrganizerEntry,
} from '../domain/organizer/entry';
import { assessmentsOf } from '../domain/organizer/plan';
import { studySubject } from '../testing/sample-study-set';
import { sampleSubject } from '../testing/sample-subject';
import { assessmentRows, dueRiskOf, urgentOf } from './organizer-view';
import { momentOf } from './when';

const subject = studySubject();
const other = studySubject(sampleSubject('astronomy'));
const NOW = Date.UTC(2026, 0, 5, 12);

const entry = (date: string, changes: Partial<OrganizerEntry> = {}): OrganizerEntry => ({
  ...createEntry(
    {
      subjectId: subject.id,
      kind: 'exam',
      note: '',
      date: date as CivilDate,
      time: null,
      weight: 60,
    },
    date,
    0,
  ),
  ...changes,
});
const assess = (...entries: OrganizerEntry[]) =>
  assessmentsOf(entries, [subject, other], [], momentOf(NOW));

it('counts an assessment as urgent up to the seventh day, and when it is late', () => {
  const dates = ['2026-01-02', '2026-01-05', '2026-01-12', '2026-01-13'];
  const urgent = urgentOf(assess(...dates.map((date) => entry(date))));
  expect(urgent.map(({ entry: { date } }) => date)).toEqual(dates.slice(0, 3));
});

it('has nothing urgent once the assessment is completed', () => {
  expect(urgentOf(assess(entry('2026-01-06', { isCompleted: true })))).toEqual([]);
});

it('marks only the subject that has something urgent, and tells the highest risk apart', () => {
  const near = assess(entry('2026-01-06'));
  expect(dueRiskOf(near, subject.id)).toBe('high');
  expect(dueRiskOf(near, other.id)).toBeNull();
  expect(dueRiskOf(assess(entry('2026-01-02')), subject.id)).toBe('other');
  expect(dueRiskOf(assess(entry('2026-01-13')), subject.id)).toBeNull();
});

/** Each row as its subject and the ids of its two columns. An entry gets its date as its id. */
const rowsOf = (...entries: OrganizerEntry[]) =>
  assessmentRows(assess(...entries)).map(({ subject, exams, projects }) => [
    subject?.id ?? null,
    exams.map((assessment) => assessment.entry.id),
    projects.map((assessment) => assessment.entry.id),
  ]);

it('puts every kind of entry in exactly one column, and only projects in the second', () => {
  const kinds: Record<EntryKind, string> = {
    exam: '2026-02-01',
    credit: '2026-02-02',
    test: '2026-02-03',
    quiz: '2026-02-04',
    project: '2026-02-05',
    deadline: '2026-02-06',
  };
  const rows = rowsOf(...ENTRY_KINDS.map((kind) => entry(kinds[kind], { kind })));
  expect(rows).toEqual([
    [
      'physics',
      ['2026-02-01', '2026-02-02', '2026-02-03', '2026-02-04', '2026-02-06'],
      ['2026-02-05'],
    ],
  ]);
});

it('gives each subject one row, the one with the nearest entry first', () => {
  const rows = rowsOf(
    entry('2026-02-09'),
    entry('2026-02-01', { subjectId: other.id, kind: 'project' }),
    entry('2026-02-03'),
    entry('2026-02-04', { subjectId: other.id, kind: 'project' }),
  );
  expect(rows).toEqual([
    ['astronomy', [], ['2026-02-01', '2026-02-04']],
    ['physics', ['2026-02-03', '2026-02-09'], []],
  ]);
});

it('keeps entries without a subject in the app together in one row, which waits its turn too', () => {
  const rows = rowsOf(
    entry('2026-02-03'),
    entry('2026-02-02', { subjectId: null, note: 'Strategie marketingu internetowego' }),
    entry('2026-02-05', { subjectId: 'dropped-by-an-update', kind: 'project' }),
  );
  expect(rows).toEqual([
    [null, ['2026-02-02'], ['2026-02-05']],
    ['physics', ['2026-02-03'], []],
  ]);
  expect(rowsOf()).toEqual([]);
});
