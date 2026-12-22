import type { StudySubject } from '../domain/kb-intake/study-set';

/** In the order of the sidebar, so `Mod+1` to `Mod+3` follow it. The app opens on the first. */
export const VIEWS = ['today', 'calendar', 'assessments'] as const;
export type View = (typeof VIEWS)[number];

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

/** The digit that opens the subject at this index, or null once the digits run out. */
export function subjectDigit(index: number): string | null {
  const position = index + 1 + VIEWS.length;
  return position > 9 ? null : String(position);
}
