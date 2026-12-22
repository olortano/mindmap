import { expect, it } from 'vitest';
import type { CivilDate } from '../domain/calendar/civil-date';
import { createEntry, type OrganizerEntry } from '../domain/organizer/entry';
import { assessmentsOf } from '../domain/organizer/plan';
import { studySubject } from '../testing/sample-study-set';
import { sampleSubject } from '../testing/sample-subject';
import { dueRiskOf, urgentOf } from './organizer-view';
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
