import { beforeEach, describe, expect, it } from 'vitest';
import {
  type CivilDate,
  type ClockTime,
  parseCivilDate,
  parseClockTime,
} from '../domain/calendar/civil-date';
import type { OrganizerEntry, StudyCheck } from '../domain/organizer/entry';
import { inMemoryDatabase } from '../testing/in-memory-database';
import type { LocalDatabase } from './database';
import { importCheck, importEntry, readOrganizer, saveOrganizerChange } from './organizer';

const NOW = 1_767_225_600_123;

function real<T>(value: T | null): T {
  if (value === null) throw new Error('expected a real day or time');
  return value;
}
const day = (text: string) => real(parseCivilDate(text));
const time = (text: string) => real(parseClockTime(text));

const entry = (change: Partial<OrganizerEntry> = {}): OrganizerEntry => ({
  id: 'exam',
  subjectId: 'microeconomics',
  kind: 'test',
  note: 'sala 12',
  date: day('2026-12-25'),
  time: time('10:00'),
  weight: 40,
  isCompleted: false,
  updatedAt: NOW,
  ...change,
});

const check = (change: Partial<StudyCheck> = {}): StudyCheck => ({
  day: day('2026-12-20'),
  taskId: 'topic:microeconomics/price-elasticity',
  ...change,
});

let database: LocalDatabase;
beforeEach(() => {
  database = inMemoryDatabase();
});

const save = (saved: OrganizerEntry) =>
  saveOrganizerChange(database, { type: 'save-entry', entry: saved });
const remove = (removed: OrganizerEntry) =>
  saveOrganizerChange(database, { type: 'remove-entry', entry: removed });

it('starts empty', async () => {
  expect(await readOrganizer(database)).toEqual({ entries: [], checks: [] });
});

describe('entries', () => {
  it('reads back every field, with and without a subject, an hour and a completion', async () => {
    const bare = entry({
      id: 'deadline',
      subjectId: null,
      kind: 'deadline',
      note: '',
      date: day('2028-02-29'),
      time: null,
      weight: 100,
      isCompleted: true,
      updatedAt: 0,
    });
    await save(entry());
    await save(bare);
    expect((await readOrganizer(database)).entries).toEqual([entry(), bare]);
  });

  it('come by date, then time, then id, those without an hour first', async () => {
    const inOrder = [
      entry({ id: 'z', date: day('2026-12-24'), time: time('23:59') }),
      entry({ id: 'y', time: null }),
      entry({ id: 'x', time: time('09:30') }),
      entry({ id: 'a' }),
      entry({ id: 'b' }),
      entry({ id: 'w', date: day('2027-01-01'), time: null }),
    ];
    for (const saved of [...inOrder].reverse()) await save(saved);
    expect((await readOrganizer(database)).entries.map(({ id }) => id)).toEqual([
      'z',
      'y',
      'x',
      'a',
      'b',
      'w',
    ]);
  });

  it('keeps the last save of an entry and leaves others alone', async () => {
    const other = entry({ id: 'other' });
    const changed = entry({
      subjectId: null,
      kind: 'project',
      note: 'raport',
      date: day('2026-12-24'),
      time: null,
      weight: 30,
      isCompleted: true,
      updatedAt: NOW - 1,
    });
    await save(entry());
    await save(other);
    await save(changed);
    await save(changed);
    expect((await readOrganizer(database)).entries).toEqual([changed, other]);
  });

  it('removes one entry, also twice, and brings it back on undo', async () => {
    const other = entry({ id: 'other' });
    await save(entry());
    await save(other);
    await remove(entry());
    await remove(entry());
    expect((await readOrganizer(database)).entries).toEqual([other]);
    await save(entry());
    expect((await readOrganizer(database)).entries).toEqual([entry(), other]);
  });
});

describe('checks', () => {
  it('are kept once per day and task, and can be taken back twice', async () => {
    const nextDay = check({ day: day('2026-12-21') });
    const otherTask = check({ taskId: 'entry:0b9f3c52-6d1e-4c8a-9f07-2a5d8e41c3b6' });
    for (const ticked of [nextDay, check(), check(), otherTask]) {
      await saveOrganizerChange(database, { type: 'check', check: ticked });
    }
    expect((await readOrganizer(database)).checks).toEqual([otherTask, check(), nextDay]);
    for (let times = 0; times < 2; times += 1) {
      await saveOrganizerChange(database, { type: 'uncheck', check: check() });
      expect((await readOrganizer(database)).checks).toEqual([otherTask, nextDay]);
    }
  });
});

describe('an import', () => {
  it('takes over an entry only when it changed later', async () => {
    await save(entry());
    await importEntry(database, entry({ note: 'earlier', updatedAt: NOW - 1 }));
    await importEntry(database, entry({ note: 'same time' }));
    expect((await readOrganizer(database)).entries).toEqual([entry()]);
    const later = entry({ note: 'later', time: null, isCompleted: true, updatedAt: NOW + 1 });
    await importEntry(database, later);
    expect((await readOrganizer(database)).entries).toEqual([later]);
  });

  it('adds a new entry, and a check that is already here stays', async () => {
    await importEntry(database, entry());
    await importCheck(database, check());
    await importCheck(database, check());
    expect(await readOrganizer(database)).toEqual({ entries: [entry()], checks: [check()] });
  });
});

describe('the schema', () => {
  it.each<[string, Partial<OrganizerEntry>]>([
    ['an unknown kind', { kind: 'party' as OrganizerEntry['kind'] }],
    ['30 February', { date: '2026-02-30' as CivilDate }],
    ['29 February in a common year', { date: '2026-02-29' as CivilDate }],
    ['a date with an hour', { date: '2026-12-25T10:00' as CivilDate }],
    ['a date without leading zeros', { date: '2026-1-5' as CivilDate }],
    ['a date in words', { date: 'Friday' as CivilDate }],
    ['24:00', { time: '24:00' as ClockTime }],
    ['10:60', { time: '10:60' as ClockTime }],
    ['a time without a leading zero', { time: '9:00' as ClockTime }],
    ['a time with seconds', { time: '10:00:00' as ClockTime }],
    ['an empty time', { time: '' as ClockTime }],
    ['a weight of 0', { weight: 0 }],
    ['a weight above 100', { weight: 101 }],
    ['a fractional weight', { weight: 33.3 }],
    ['a negative change date', { updatedAt: -1 }],
    ['a fractional change date', { updatedAt: 0.5 }],
  ])('refuses %s', async (_name, change) => {
    await expect(save(entry(change))).rejects.toThrow(/constraint failed|cannot store REAL/);
    expect((await readOrganizer(database)).entries).toEqual([]);
  });

  it('refuses a completion other than 0 and 1', async () => {
    await save(entry());
    await expect(database.execute('UPDATE organizer_entries SET is_completed = 2')).rejects.toThrow(
      'CHECK constraint failed',
    );
  });

  it('refuses a check on a day that does not exist', async () => {
    const broken = check({ day: '2026-04-31' as CivilDate });
    await expect(importCheck(database, broken)).rejects.toThrow('CHECK constraint failed');
    expect((await readOrganizer(database)).checks).toEqual([]);
  });
});

describe('a damaged file', () => {
  it.each([
    ["UPDATE organizer_entries SET due_date = '2026-02-30'", '2026-02-30'],
    ["UPDATE organizer_entries SET due_time = '24:00'", '24:00'],
    ["UPDATE study_checks SET day = '2026-04-31'", '2026-04-31'],
  ])('is reported instead of read: %s', async (damage, value) => {
    await save(entry());
    await importCheck(database, check());
    await database.execute('PRAGMA ignore_check_constraints = ON');
    await database.execute(damage);
    await expect(readOrganizer(database)).rejects.toThrow(value);
  });
});

it('is added without touching what an older version saved', async () => {
  const older = inMemoryDatabase({
    '0004_exercise_attempts.sql': `
      INSERT INTO settings VALUES ('locale', 'pl');
      INSERT INTO subjects VALUES ('physics', '{"id":"physics"}');
      INSERT INTO card_progress VALUES
        ('physics', 'exercise:average-speed', 0.30000000000000004, 1, 2.3065, 2.5, 1767225600123);
      INSERT INTO exercise_attempts VALUES
        ('physics', 'average-speed', 1767225600123, 3, 2.5, 'm/s', 'wrong-value', 2,
         'exercise:average-speed')`,
  });
  const rowsOf = (table: string) => older.select<object[]>(`SELECT * FROM ${table}`);
  expect(await rowsOf('settings')).toEqual([{ key: 'locale', value: 'pl' }]);
  expect(await rowsOf('subjects')).toEqual([{ id: 'physics', content: '{"id":"physics"}' }]);
  expect(await rowsOf('card_progress')).toEqual([
    {
      subject_id: 'physics',
      card_id: 'exercise:average-speed',
      mastery: 0.1 + 0.2,
      review_count: 1,
      fsrs_stability: 2.3065,
      fsrs_difficulty: 2.5,
      fsrs_reviewed_at: NOW,
    },
  ]);
  expect(await rowsOf('exercise_attempts')).toEqual([
    {
      subject_id: 'physics',
      exercise_id: 'average-speed',
      answered_at: NOW,
      variant: 3,
      answer: 2.5,
      unit: 'm/s',
      outcome: 'wrong-value',
      hints_used: 2,
      card_id: 'exercise:average-speed',
    },
  ]);
  expect(await readOrganizer(older)).toEqual({ entries: [], checks: [] });
});
