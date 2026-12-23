import type { CivilDate } from '../domain/calendar/civil-date';
import type { Subject } from '../domain/knowledge/subject';
import type { Duplicate } from '../domain/organizer/duplicates';
import type { EntryDraft } from '../domain/organizer/entry';
import type { Assessment } from '../domain/organizer/plan';
import { RISK_SEGMENTS, type Risk, type RiskTier } from '../domain/organizer/risk';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import type { ImportRow } from './calendar-panel';
import type { OrganizerMessage } from './organizer-state';
import { type DayAgenda, highestRisk } from './organizer-view';
import { capitalized, formatDay, formatDaysLeft, formatDayWithYear, formatFullDay } from './when';

const SEPARATOR = ' · ';

const RISKS = {
  low: { glyph: '✓', label: 'risk.low' },
  medium: { glyph: '▲', label: 'risk.medium' },
  high: { glyph: '◆', label: 'risk.high' },
} satisfies Record<RiskTier, { glyph: string; label: MessageKey }>;

export function riskGlyph({ tier }: Risk): string {
  return RISKS[tier].glyph;
}

export function riskName({ tier }: Risk, locale: Locale): string {
  return translate(locale, RISKS[tier].label);
}

export function riskBarText({ segments }: Risk, locale: Locale): string {
  return translate(locale, 'risk.bar', { segments, total: RISK_SEGMENTS });
}

export function percentOf(mastery: number): number {
  return Math.round(mastery * 100);
}

export function statusText({ risk, mastery }: Assessment, locale: Locale): string {
  if (risk === null) return translate(locale, 'organizer.passed');
  const known =
    mastery === null
      ? translate(locale, 'risk.masteryUnknown')
      : translate(locale, 'risk.mastery', { percent: percentOf(mastery) });
  return `${riskName(risk, locale)}${SEPARATOR}${known}`;
}

type NamedEntry = Pick<EntryDraft, 'subjectId' | 'kind' | 'note'>;

export function entryTitle(
  entry: NamedEntry,
  subjects: readonly Subject[],
  locale: Locale,
): string {
  const subject = subjects.find(({ id }) => id === entry.subjectId);
  const kind = translate(locale, `entry.${entry.kind}`);
  if (subject !== undefined) return `${subject.title[locale]}: ${ownName(entry, locale)}`;
  if (entry.note === '') return kind;
  const note = capitalized(entry.note, locale);
  return entry.kind === 'deadline' ? note : `${note}: ${kind}`;
}

/** Without the subject, for a place that names it already. */
export function ownName({ kind, note }: NamedEntry, locale: Locale): string {
  const name = translate(locale, `entry.${kind}`);
  if (note === '') return name;
  return kind === 'deadline' ? capitalized(note, locale) : `${name} ${note}`;
}

export function entryWhen(
  { date, time }: Pick<EntryDraft, 'date' | 'time'>,
  today: CivilDate,
  locale: Locale,
): string {
  const day = formatDay(locale, date, today);
  return time === null ? day : `${day}${SEPARATOR}${time}`;
}

export function readingText(
  draft: EntryDraft,
  subjects: readonly Subject[],
  today: CivilDate,
  locale: Locale,
): string {
  return [
    entryTitle(draft, subjects, locale),
    entryWhen(draft, today, locale),
    weightText(draft, locale),
  ].join(SEPARATOR);
}

export function entryMeta(
  { entry, daysLeft }: Assessment,
  today: CivilDate,
  locale: Locale,
): string {
  return [
    entryWhen(entry, today, locale),
    formatDaysLeft(locale, daysLeft),
    weightText(entry, locale),
  ].join(SEPARATOR);
}

function weightText({ weight }: Pick<EntryDraft, 'weight'>, locale: Locale): string {
  return translate(locale, 'entry.weight', { weight });
}

export function dayLabel(
  { day, open, reviews }: DayAgenda,
  subjects: readonly Subject[],
  locale: Locale,
): string {
  const risk = highestRisk(open);
  return [
    formatFullDay(locale, day),
    ...open.map(({ entry }) =>
      [entryTitle(entry, subjects, locale), entry.time].filter((part) => part !== null).join(', '),
    ),
    ...(risk === null ? [] : [translate(locale, 'risk.named', { risk: riskName(risk, locale) })]),
    ...(reviews === 0 ? [] : [reviewsText(reviews, locale)]),
  ].join('. ');
}

export function reviewsText(count: number, locale: Locale): string {
  return translate(locale, 'calendar.reviews', { count });
}

/** Empty for a change that could not be saved, because an alert says so already. */
export function messageText(
  message: OrganizerMessage,
  subjects: readonly Subject[],
  locale: Locale,
): string {
  if (message.type === 'not-saved') return '';
  if (message.type === 'imported') {
    return translate(locale, 'import.added', { count: message.count });
  }
  return translate(locale, `organizer.${message.type}`, {
    name: entryTitle(message.entry, subjects, locale),
  });
}

/** The date with its year, because the line of a file may mean another one. */
export function rowWhen({ date, time }: Pick<EntryDraft, 'date' | 'time'>, locale: Locale): string {
  const day = formatDayWithYear(locale, date);
  return time === null ? day : `${day}${SEPARATOR}${time}`;
}

export function rowName(
  { draft, number }: ImportRow,
  subjects: readonly Subject[],
  locale: Locale,
): string {
  const name = `${entryTitle(draft, subjects, locale)}, ${rowWhen(draft, locale)}`;
  return translate(locale, 'import.rowName', { name, line: number });
}

export function rowMeta({ draft, number }: ImportRow, locale: Locale): string {
  return [translate(locale, 'import.line', { line: number }), weightText(draft, locale)].join(
    SEPARATOR,
  );
}

/** `rows` are the drafts that the duplicate was looked for among. */
export function duplicateText(
  { match, of }: Duplicate,
  rows: readonly ImportRow[],
  subjects: readonly Subject[],
  locale: Locale,
): string {
  if (of.type === 'saved') {
    const name = `${entryTitle(of.entry, subjects, locale)}, ${rowWhen(of.entry, locale)}`;
    return translate(locale, `duplicate.saved.${match}`, { name });
  }
  const row = rows[of.index];
  if (row === undefined) return '';
  const name = `${entryTitle(row.draft, subjects, locale)}, ${rowWhen(row.draft, locale)}`;
  return translate(locale, `duplicate.line.${match}`, { name, line: row.number });
}
