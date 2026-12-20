import { expect, it } from 'vitest';
import { formatWhen, localDate } from './when';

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

it('names export files by the local date', () => {
  expect(localDate(new Date(2026, 0, 5, 0, 10).getTime())).toBe('2026-01-05');
});
