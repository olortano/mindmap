declare const brand: unique symbol;

/** A day on the wall calendar as `YYYY-MM-DD`, without a time zone. Sorts as text. */
export type CivilDate = string & { readonly [brand]: 'CivilDate' };

/** A time on the wall clock as `HH:MM`, from 00:00 to 23:59. Sorts as text. */
export type ClockTime = string & { readonly [brand]: 'ClockTime' };

export interface Moment {
  readonly date: CivilDate;
  readonly time: ClockTime;
}

/** Monday is 0 and Sunday is 6. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const DAYS_IN_WEEK = 7;

/** Null when there is no such day, for example 30 February. */
export function civilDate(year: number, month: number, day: number): CivilDate | null {
  const isReal =
    [year, month, day].every(Number.isInteger) &&
    year >= 1 &&
    year <= 9999 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month);
  return isReal ? (`${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` as CivilDate) : null;
}

export function parseCivilDate(text: string): CivilDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return match && civilDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

/** Null when no clock shows it, for example 24:00. */
export function clockTime(hours: number, minutes: number): ClockTime | null {
  const isReal =
    [hours, minutes].every(Number.isInteger) &&
    hours >= 0 &&
    hours <= 23 &&
    minutes >= 0 &&
    minutes <= 59;
  return isReal ? (`${pad(hours, 2)}:${pad(minutes, 2)}` as ClockTime) : null;
}

export function parseClockTime(text: string): ClockTime | null {
  const match = /^(\d{2}):(\d{2})$/.exec(text);
  return match && clockTime(Number(match[1]), Number(match[2]));
}

export function addDays(date: CivilDate, days: number): CivilDate {
  return fromDaysSinceEpoch(daysSinceEpoch(date) + days);
}

/** Keeps the day of the month where it can: 31 January plus one month is the last of February. */
export function addMonths(date: CivilDate, months: number): CivilDate {
  const { year, month, day } = partsOf(date);
  const index = year * 12 + month - 1 + months;
  const target = { year: Math.floor(index / 12), month: (((index % 12) + 12) % 12) + 1 };
  return toCivilDate({ ...target, day: Math.min(day, daysInMonth(target.year, target.month)) });
}

/** Negative when `to` comes first. */
export function daysBetween(from: CivilDate, to: CivilDate): number {
  return daysSinceEpoch(to) - daysSinceEpoch(from);
}

/** 1 January 1970 was a Thursday. */
const EPOCH_WEEKDAY: Weekday = 3;

export function weekdayOf(date: CivilDate): Weekday {
  return ((((daysSinceEpoch(date) + EPOCH_WEEKDAY) % DAYS_IN_WEEK) + DAYS_IN_WEEK) %
    DAYS_IN_WEEK) as Weekday;
}

export function weekOf(date: CivilDate): readonly CivilDate[] {
  const monday = addDays(date, -weekdayOf(date));
  return Array.from({ length: DAYS_IN_WEEK }, (_, index) => addDays(monday, index));
}

/** Whole weeks that cover the month of `date`, so the first and last may reach into others. */
export function monthWeeksOf(date: CivilDate): readonly (readonly CivilDate[])[] {
  const { year, month } = partsOf(date);
  const first = toCivilDate({ year, month, day: 1 });
  const length = daysInMonth(year, month);
  const count = Math.ceil((weekdayOf(first) + length) / DAYS_IN_WEEK);
  return Array.from({ length: count }, (_, week) => weekOf(addDays(first, week * DAYS_IN_WEEK)));
}

export function isSameMonth(a: CivilDate, b: CivilDate): boolean {
  return a.slice(0, 7) === b.slice(0, 7);
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

interface DateParts {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export function partsOf(date: CivilDate): DateParts {
  const [year = 0, month = 0, day = 0] = date.split('-').map(Number);
  return { year, month, day };
}

function toCivilDate({ year, month, day }: DateParts): CivilDate {
  const date = civilDate(year, month, day);
  if (date === null) throw new RangeError(`No such day: ${year}-${month}-${day}`);
  return date;
}

const DAYS_PER_ERA = 146_097;
const DAYS_FROM_YEAR_0_TO_EPOCH = 719_468;

function daysSinceEpoch(date: CivilDate): number {
  const { year, month, day } = partsOf(date);
  const shifted = month > 2 ? year : year - 1;
  const era = Math.floor(shifted / 400);
  const yearOfEra = shifted - era * 400;
  const dayOfYear = Math.floor((153 * (month > 2 ? month - 3 : month + 9) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * DAYS_PER_ERA + dayOfEra - DAYS_FROM_YEAR_0_TO_EPOCH;
}

function fromDaysSinceEpoch(number: number): CivilDate {
  const shifted = number + DAYS_FROM_YEAR_0_TO_EPOCH;
  const era = Math.floor(shifted / DAYS_PER_ERA);
  const dayOfEra = shifted - era * DAYS_PER_ERA;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1460) +
      Math.floor(dayOfEra / 36_524) -
      Math.floor(dayOfEra / 146_096)) /
      365,
  );
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const shiftedMonth = Math.floor((5 * dayOfYear + 2) / 153);
  const month = shiftedMonth < 10 ? shiftedMonth + 3 : shiftedMonth - 9;
  return toCivilDate({
    year: yearOfEra + era * 400 + (month <= 2 ? 1 : 0),
    month,
    day: dayOfYear - Math.floor((153 * shiftedMonth + 2) / 5) + 1,
  });
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}
