import type { StudySubject } from '../domain/kb-intake/study-set';
import { fold } from '../domain/knowledge/fold';

/** In the order of the sidebar, so `Mod+1` and `Mod+2` follow it. */
export const VIEWS = ['assessments', 'calendar'] as const;
export type View = (typeof VIEWS)[number];

/** The app opens on it, and every other screen closes to it. */
export const GROUND = 'assessments' satisfies View;

export const COURSE_TABS = ['map', 'review', 'glossary'] as const;
export type CourseTab = (typeof COURSE_TABS)[number];

export type Section = View | CourseTab | 'intake' | 'data';

/** What a row of the sidebar opens. */
export type Place = View | 'intake' | 'data' | { readonly subject: StudySubject };

/** Null when no row has this number. The subjects come after the views, up to `Mod+9`. */
export function placeAt(position: number, subjects: readonly StudySubject[]): Place | null {
  const view = VIEWS[position - 1];
  if (view !== undefined) return view;
  const subject = subjects[position - 1 - VIEWS.length];
  return subject === undefined ? null : { subject };
}

export interface SubjectRow {
  readonly subject: StudySubject;
  /** Opens the subject with `Mod`, or null once the digits run out. */
  readonly digit: string | null;
}

/**
 * The subjects whose Polish or English title has every word of the query. Each keeps the digit it has
 * in the full list, because that is the one its key opens.
 */
export function subjectRows(
  subjects: readonly StudySubject[],
  query: string,
): readonly SubjectRow[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return subjects
    .map((subject, index) => ({ subject, digit: subjectDigit(index) }))
    .filter(({ subject: { title } }) => {
      const names = fold(`${title.pl} ${title.en}`);
      return words.every((word) => names.includes(word));
    });
}

function subjectDigit(index: number): string | null {
  const position = index + 1 + VIEWS.length;
  return position > 9 ? null : String(position);
}
