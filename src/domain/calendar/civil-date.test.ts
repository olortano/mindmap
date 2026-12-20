import { describe, expect, it } from 'vitest';
import {
  addMonths,
  type CivilDate,
  civilDate,
  clockTime,
  daysBetween,
  monthWeeksOf,
  parseCivilDate,
  parseClockTime,
  weekOf,
} from './civil-date';

const day = (text: string): CivilDate => {
  const date = parseCivilDate(text);
  if (date === null) throw new Error(`Not a day: ${text}`);
  return date;
};

describe('days that exist', () => {
  it.each([
    ['2026-12-20', true],
    ['2028-02-29', true],
    ['2000-02-29', true],
    ['2026-02-29', false],
    ['1900-02-29', false],
    ['2026-04-31', false],
    ['2026-13-01', false],
    ['2026-00-10', false],
    ['2026-01-00', false],
    ['0000-01-01', false],
    ['2026-1-5', false],
    ['2026-12-20T10:00', false],
  ])('%s: %s', (text, exists) => {
    expect(parseCivilDate(text)).toBe(exists ? text : null);
  });

  it('is written with leading zeros', () => {
    expect(civilDate(2027, 1, 5)).toBe('2027-01-05');
    expect(civilDate(2027, 1.5, 5)).toBeNull();
  });
});

it('accepts the times a clock shows', () => {
  expect([clockTime(0, 0), clockTime(9, 5), clockTime(23, 59)]).toEqual([
    '00:00',
    '09:05',
    '23:59',
  ]);
  expect([clockTime(24, 0), clockTime(10, 60), clockTime(-1, 0)]).toEqual([null, null, null]);
  expect([parseClockTime('14:30'), parseClockTime('25:00'), parseClockTime('9:30')]).toEqual([
    '14:30',
    null,
    null,
  ]);
});

it('counts days in both directions', () => {
  expect(daysBetween(day('2026-12-20'), day('2027-01-11'))).toBe(22);
  expect(daysBetween(day('2027-01-11'), day('2026-12-20'))).toBe(-22);
});

it('keeps the end of the month when it moves by months', () => {
  expect(addMonths(day('2027-01-31'), 1)).toBe('2027-02-28');
  expect(addMonths(day('2026-12-20'), 1)).toBe('2027-01-20');
  expect(addMonths(day('2027-01-20'), -1)).toBe('2026-12-20');
  expect(addMonths(day('2027-03-31'), -13)).toBe('2026-02-28');
});

it('starts weeks on Monday', () => {
  expect(weekOf(day('2026-12-20'))).toEqual([
    '2026-12-14',
    '2026-12-15',
    '2026-12-16',
    '2026-12-17',
    '2026-12-18',
    '2026-12-19',
    '2026-12-20',
  ]);
});

it('covers a month with whole weeks', () => {
  const ends = (text: string) => {
    const weeks = monthWeeksOf(day(text));
    return [weeks.length, weeks[0]?.[0], weeks.at(-1)?.at(-1)];
  };
  expect(ends('2026-12-20')).toEqual([5, '2026-11-30', '2027-01-03']);
  expect(ends('2027-02-10')).toEqual([4, '2027-02-01', '2027-02-28']);
  expect(ends('2027-05-31')).toEqual([6, '2027-04-26', '2027-06-06']);
});
