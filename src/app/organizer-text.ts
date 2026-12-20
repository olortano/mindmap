import type { CivilDate } from '../domain/calendar/civil-date';
import type { Subject } from '../domain/knowledge/subject';
import type { EntryDraft } from '../domain/organizer/entry';
import { type Assessment, MINUTES_PER_TASK, type StudyTask } from '../domain/organizer/plan';
import { RISK_SEGMENTS, type Risk, type RiskTier } from '../domain/organizer/risk';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import type { OrganizerMessage } from './organizer-state';
import { type DayAgenda, highestRisk } from './organizer-view';
import { capitalized, formatDay, formatDaysLeft, formatFullDay } from './when';

const SEPARATOR = ' · ';

const RISKS = {
  low: { glyph: '✓', label: 'risk.low' },
  medium: { glyph: '▲', label: 'risk.medium' },
  high: { glyph: '◆', label: 'risk.high' },
} satisfies Record<RiskTier, { glyph: string; label: MessageKey }>;

export const REASONS = {
  urgent: { glyph: '◆', label: 'plan.urgent' },
  weak: { glyph: '△', label: 'knowledge.weak' },
  planned: { glyph: '○', label: 'plan.planned' },
} satisfies Record<StudyTask['reason'], { glyph: string; label: MessageKey }>;

const ACTIVITIES = {
  learn: 'plan.learn',
  recall: 'plan.recall',
  prepare: 'plan.prepare',
} satisfies Record<StudyTask['activity'], MessageKey>;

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

function ownName({ kind, note }: NamedEntry, locale: Locale): string {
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

export function taskTitle(
  { topic, activity, assessment }: StudyTask,
  subjects: readonly Subject[],
  locale: Locale,
): string {
  const name = topic?.title[locale] ?? entryTitle(assessment.entry, subjects, locale);
  return translate(locale, ACTIVITIES[activity], { name });
}

export function taskMeta(
  { topic, assessment: { entry, subject } }: StudyTask,
  today: CivilDate,
  locale: Locale,
): string {
  const minutes = translate(locale, 'plan.minutes', { minutes: MINUTES_PER_TASK });
  if (topic === null || subject === null) {
    return [minutes, entryWhen(entry, today, locale)].join(SEPARATOR);
  }
  const serves = `${ownName(entry, locale)}, ${formatDay(locale, entry.date, today)}`;
  return [subject.title[locale], minutes, serves].join(SEPARATOR);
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
  plan: readonly StudyTask[],
  subjects: readonly Subject[],
  locale: Locale,
): string {
  switch (message.type) {
    case 'not-saved':
      return '';
    case 'checked':
    case 'unchecked': {
      const task = plan.find(({ id }) => id === message.check.taskId);
      const name = task === undefined ? '' : taskTitle(task, subjects, locale);
      return name && translate(locale, `organizer.${message.type}`, { name });
    }
    default:
      return translate(locale, `organizer.${message.type}`, {
        name: entryTitle(message.entry, subjects, locale),
      });
  }
}
