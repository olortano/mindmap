import type { CivilDate } from '../domain/calendar/civil-date';
import { cardsOf, reviewCardsOf } from '../domain/cards/cards';
import { dueAt } from '../domain/fsrs/fsrs-state';
import type { StudySubject } from '../domain/kb-intake/study-set';
import type { Subject } from '../domain/knowledge/subject';
import type { EntryKind } from '../domain/organizer/entry';
import {
  type Assessment,
  assessmentsOf,
  type Outlook,
  outlookOf,
  planDay,
} from '../domain/organizer/plan';
import type { Risk } from '../domain/organizer/risk';
import { type CardProgress, knowledgeState, progressOf } from '../domain/progress/card-progress';
import type { SavedData } from './session';
import { localDate, momentOf } from './when';

export interface OrganizerView {
  readonly today: CivilDate;
  readonly assessments: readonly Assessment[];
  readonly outlook: Outlook | null;
  readonly reviews: ReadonlyMap<CivilDate, number>;
}

export function viewOrganizer(saved: SavedData, now: number): OrganizerView {
  const { subjects, progress, organizer } = saved;
  const moment = momentOf(now);
  const assessments = assessmentsOf(organizer.entries, subjects, progress, moment);
  const plan = planDay(assessments, progress, organizer.checks, moment.date);
  return {
    today: moment.date,
    assessments,
    outlook: outlookOf(plan, progress),
    reviews: reviewsByDay(subjects, progress, now),
  };
}

/** How many cards are due on each day. The overdue ones wait today. */
export function reviewsByDay(
  subjects: readonly StudySubject[],
  progress: readonly CardProgress[],
  now: number,
): ReadonlyMap<CivilDate, number> {
  const counts = new Map<CivilDate, number>();
  for (const subject of subjects) {
    const byCard = progressOf(progress, subject.id);
    for (const { id } of reviewCardsOf(subject, byCard)) {
      const reviewed = byCard.get(id);
      if (reviewed === undefined) continue;
      const day = localDate(Math.max(now, dueAt(reviewed.fsrs)));
      counts.set(day, (counts.get(day) ?? 0) + 1);
    }
  }
  return counts;
}

export type AssessmentColumn = 'exams' | 'projects';

/** A record, so that a new kind of entry does not compile until it has a column. */
export const COLUMN_OF: Readonly<Record<EntryKind, AssessmentColumn>> = {
  exam: 'exams',
  credit: 'exams',
  test: 'exams',
  quiz: 'exams',
  deadline: 'exams',
  project: 'projects',
};

export interface SubjectRow extends Readonly<Record<AssessmentColumn, readonly Assessment[]>> {
  /** Null for all entries that name no subject in the app. */
  readonly subject: Subject | null;
}

/** Sorted entries give the subject with the nearest one first. */
export function assessmentRows(assessments: readonly Assessment[]): readonly SubjectRow[] {
  const subjects = new Map(assessments.map(({ subject }) => [subject?.id ?? null, subject]));
  return [...subjects].map(([id, subject]) => {
    const own = assessments.filter((assessment) => (assessment.subject?.id ?? null) === id);
    const inColumn = (column: AssessmentColumn) =>
      own.filter(({ entry }) => COLUMN_OF[entry.kind] === column);
    return { subject, exams: inColumn('exams'), projects: inColumn('projects') };
  });
}

export interface DayAgenda {
  readonly day: CivilDate;
  readonly open: readonly Assessment[];
  readonly reviews: number;
}

export function agendaOf(day: CivilDate, { assessments, reviews }: OrganizerView): DayAgenda {
  return {
    day,
    open: assessments.filter(({ entry }) => entry.date === day && !entry.isCompleted),
    reviews: reviews.get(day) ?? 0,
  };
}

export function highestRisk(assessments: readonly Assessment[]): Risk | null {
  return assessments.reduce<Risk | null>(
    (highest, { risk }) =>
      risk !== null && risk.segments > (highest?.segments ?? 0) ? risk : highest,
    null,
  );
}

const DUE_SOON_DAYS = 7;

/** Still to pass and due within a week, or already late. */
export function urgentOf(assessments: readonly Assessment[]): readonly Assessment[] {
  return assessments.filter(
    ({ entry, daysLeft }) => !entry.isCompleted && daysLeft <= DUE_SOON_DAYS,
  );
}

export type DueRisk = 'high' | 'other';

/** Null when nothing of the subject is urgent. */
export function dueRiskOf(assessments: readonly Assessment[], subjectId: string): DueRisk | null {
  const urgent = urgentOf(assessments).filter(({ subject }) => subject?.id === subjectId);
  if (urgent.length === 0) return null;
  return urgent.some(({ risk }) => risk?.tier === 'high') ? 'high' : 'other';
}

/** The mastered part of all cards of the subject, from 0 to 1. */
export function masteryOf(progress: readonly CardProgress[], subject: StudySubject): number {
  const byCard = progressOf(progress, subject.id);
  const cards = cardsOf(subject);
  const mastered = cards.filter(({ id }) => knowledgeState(byCard.get(id) ?? null) === 'mastered');
  return cards.length === 0 ? 0 : mastered.length / cards.length;
}
