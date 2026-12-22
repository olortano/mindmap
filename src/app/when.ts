import {
  type CivilDate,
  civilDate,
  clockTime,
  daysBetween,
  type Moment,
  partsOf,
} from '../domain/calendar/civil-date';
import type { Locale } from '../i18n/translate';

const RELATIVE_UP_TO_DAYS = 30;
const YEAR_FROM_DAYS = 300;

/** Names a moment the way a person would: "today, 14:30", "in 8 days", "12 March". */
export function formatWhen(
  locale: Locale,
  at: number,
  now: number,
  month: 'long' | 'short' = 'long',
): string {
  const days = calendarDaysBetween(now, at);
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (days === 0) {
    const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' }).format(at);
    return `${relative.format(0, 'day')}, ${time}`;
  }
  if (days > 0 && days <= RELATIVE_UP_TO_DAYS) return relative.format(days, 'day');
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month,
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(at);
}

export function localDate(now: number): CivilDate {
  return momentOf(now).date;
}

export function momentOf(now: number): Moment {
  const at = new Date(now);
  const date = civilDate(at.getFullYear(), at.getMonth() + 1, at.getDate());
  const time = clockTime(at.getHours(), at.getMinutes());
  if (date === null || time === null) throw new RangeError(`No calendar shows ${now}`);
  return { date, time };
}

export function formatDay(locale: Locale, date: CivilDate, today: CivilDate): string {
  if (Math.abs(daysBetween(today, date)) >= YEAR_FROM_DAYS) return formatDayWithYear(locale, date);
  const part = partsIn(locale, date, 'short');
  return `${part('weekday')} ${part('day')} ${part('month')}`;
}

/** For a date that comes from a file, where a wrong year is easy to miss. */
export function formatDayWithYear(locale: Locale, date: CivilDate): string {
  const part = partsIn(locale, date, 'short');
  return `${part('weekday')} ${part('day')} ${part('month')} ${part('year')}`;
}

export function formatFullDay(locale: Locale, date: CivilDate): string {
  const part = partsIn(locale, date, 'long');
  return `${part('weekday')}, ${part('day')} ${part('month')} ${part('year')}`;
}

/** "Grudzień 2026", which is another form of the word than the one beside a day. */
export function formatMonth(locale: Locale, date: CivilDate): string {
  const format = new Intl.DateTimeFormat(locale, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return capitalized(format.format(atNoon(date)), locale);
}

export function formatWeekday(locale: Locale, date: CivilDate): string {
  return partsIn(locale, date, 'short')('weekday');
}

export function formatDaysLeft(locale: Locale, days: number): string {
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day');
}

export function capitalized(text: string, locale: Locale): string {
  return text.replace(/^./u, (first) => first.toLocaleUpperCase(locale));
}

type PartName = 'weekday' | 'day' | 'month' | 'year';

/** The parts in our own order, because Polish and English would each use another one. */
function partsIn(
  locale: Locale,
  date: CivilDate,
  length: 'long' | 'short',
): (name: PartName) => string {
  const format = new Intl.DateTimeFormat(locale, {
    weekday: length,
    day: 'numeric',
    month: length,
    year: 'numeric',
    timeZone: 'UTC',
  });
  const parts = format.formatToParts(atNoon(date));
  return (name) => {
    const text = parts.find(({ type }) => type === name)?.value.replace(/\.$/, '') ?? '';
    return name === 'weekday' ? capitalized(text, locale) : text;
  };
}

function atNoon(date: CivilDate): number {
  const { year, month, day } = partsOf(date);
  return Date.UTC(year, month - 1, day, 12);
}

/** Rounding absorbs the 23- and 25-hour days around clock changes. */
function calendarDaysBetween(from: number, to: number): number {
  return Math.round((startOfDay(to) - startOfDay(from)) / 86_400_000);
}

function startOfDay(at: number): number {
  return new Date(at).setHours(0, 0, 0, 0);
}
