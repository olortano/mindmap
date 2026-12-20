import type { Locale } from '../i18n/translate';

const RELATIVE_UP_TO_DAYS = 30;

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

export function localDate(now: number): string {
  const date = new Date(now);
  const twoDigits = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
}

/** Rounding absorbs the 23- and 25-hour days around clock changes. */
function calendarDaysBetween(from: number, to: number): number {
  return Math.round((startOfDay(to) - startOfDay(from)) / 86_400_000);
}

function startOfDay(at: number): number {
  return new Date(at).setHours(0, 0, 0, 0);
}
