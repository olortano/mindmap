import { expect, it } from 'vitest';
import { type CivilDate, parseCivilDate } from '../domain/calendar/civil-date';
import { formatDay, formatFullDay, formatMonth, formatWhen, localDate, momentOf } from './when';

function day(text: string): CivilDate {
  const date = parseCivilDate(text);
  if (date === null) throw new Error(`Expected a day: ${text}`);
  return date;
}

const now = new Date(2026, 11, 20, 23, 30).getTime();

it('names close days in words and adds the time for today', () => {
  expect(formatWhen('pl', new Date(2026, 11, 20, 23, 45).getTime(), now)).toBe('dzisiaj, 23:45');
  expect(formatWhen('en', new Date(2026, 11, 20, 23, 45).getTime(), now)).toMatch(/^today, 11:45/);
});

it('counts calendar days, not 24-hour spans', () => {
  expect(formatWhen('pl', new Date(2026, 11, 21, 0, 15).getTime(), now)).toBe('jutro');
  expect(formatWhen('en', new Date(2026, 11, 28, 8).getTime(), now)).toBe('in 8 days');
});

it('switches to a date for distant days and adds the year when it differs', () => {
  expect(formatWhen('pl', new Date(2027, 2, 12).getTime(), now)).toBe('12 marca 2027');
  expect(formatWhen('en', new Date(2026, 8, 1).getTime(), new Date(2026, 1, 1).getTime())).toBe(
    'September 1',
  );
  expect(formatWhen('en', new Date(2027, 2, 12).getTime(), now, 'short')).toBe('Mar 12, 2027');
});

it('reads the day and the time from the clock on the wall', () => {
  expect(momentOf(new Date(2026, 0, 5, 0, 10).getTime())).toEqual({
    date: '2026-01-05',
    time: '00:10',
  });
});

it('puts weekday, day and month in the same order in both languages', () => {
  const today = day('2026-12-20');
  expect(formatDay('pl', day('2026-12-25'), today)).toBe('Pt 25 gru');
  expect(formatDay('en', day('2026-12-25'), today)).toBe('Fri 25 Dec');
  expect(formatDay('pl', day('2027-01-11'), today)).toBe('Pon 11 sty');
  expect(formatDay('en', day('2028-01-05'), today)).toBe('Wed 5 Jan 2028');
  expect(formatFullDay('pl', today)).toBe('Niedziela, 20 grudnia 2026');
  expect(formatFullDay('en', today)).toBe('Sunday, 20 December 2026');
  expect(formatMonth('pl', today)).toBe('Grudzień 2026');
});

it('names export files by the local date', () => {
  expect(localDate(new Date(2026, 0, 5, 0, 10).getTime())).toBe('2026-01-05');
});
