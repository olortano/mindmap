import { expect, it } from 'vitest';
import { addDays, civilDate, weekdayOf } from '../domain/calendar/civil-date';

it('agrees with the calendar of the platform on every day of 400 years', () => {
  let date = civilDate(1899, 12, 31);
  for (let at = Date.UTC(1899, 11, 31); at <= Date.UTC(2300, 0, 1); at += 86_400_000) {
    const platform = new Date(at);
    const expected = [platform.toISOString().slice(0, 10), (platform.getUTCDay() + 6) % 7];
    if (date === null || date !== expected[0] || weekdayOf(date) !== expected[1]) {
      throw new Error(`${date} is not ${expected.join(', weekday ')}`);
    }
    date = addDays(date, 1);
  }
  expect(date).toBe('2300-01-02');
});
