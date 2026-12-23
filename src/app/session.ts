import type { ListedTopic } from '../domain/course/topic';
import type { ExerciseAttempt } from '../domain/exercises/attempt';
import type { IntakeDraft } from '../domain/kb-intake/intake-draft';
import type { StudySet, StudySubject } from '../domain/kb-intake/study-set';
import type { Subject } from '../domain/knowledge/subject';
import type { OpenTest } from '../domain/open-test/open-test';
import type { Organizer } from '../domain/organizer/entry';
import type { CardProgress } from '../domain/progress/card-progress';
import type { TutorData } from '../domain/tutor/thread';
import { isLocale, type Locale } from '../i18n/translate';
import { starterSubjects } from '../kb/starter-subjects';
import { readAttempts } from '../storage/attempts';
import { readTopics } from '../storage/course-topics';
import { type LocalDatabase, openDatabase } from '../storage/database';
import { readIntakeDraft } from '../storage/intake-draft';
import { readOpenTests } from '../storage/open-tests';
import { readOrganizer } from '../storage/organizer';
import { readProgress } from '../storage/progress';
import { readSetting, readSingleKeys, saveSetting } from '../storage/settings';
import { readStudySets } from '../storage/study-sets';
import { readSubjects, saveStarterSubjects } from '../storage/subjects';
import { readTutor } from '../storage/tutor';
import { isThemeChoice, type ThemeChoice } from './theme';

const LOCALE_SETTING = 'locale';
const THEME_SETTING = 'theme';

export interface SavedData {
  /** Those of mindmap-kb, then those that the student made. */
  readonly subjects: readonly StudySubject[];
  /** By subject, in the order that the student gave them. Without the text of their files. */
  readonly topics: readonly ListedTopic[];
  readonly progress: readonly CardProgress[];
  readonly attempts: readonly ExerciseAttempt[];
  /** The finished ones of every subject, newest first. */
  readonly openTests: readonly OpenTest[];
  readonly organizer: Organizer;
  /** The provider and the conversations. API keys are in the OS keychain, never here. */
  readonly tutor: TutorData;
  /** Null when no study set is in progress. */
  readonly intakeDraft: IntakeDraft | null;
  /** Null follows the system. */
  readonly locale: Locale | null;
  /** Null was never chosen, and follows the system too. */
  readonly theme: ThemeChoice | null;
  /** Null means on. */
  readonly singleKeys: boolean | null;
}

export type Preference = Partial<Pick<SavedData, 'locale' | 'theme' | 'singleKeys'>>;

export interface Session {
  readonly database: LocalDatabase;
  readonly saved: SavedData;
}

export async function openSession(): Promise<Session> {
  const database = await openDatabase();
  await saveStarterSubjects(database, starterSubjects());
  return { database, saved: await readSavedData(database) };
}

export async function readSavedData(database: LocalDatabase): Promise<SavedData> {
  const [
    subjects,
    studySets,
    topics,
    progress,
    attempts,
    openTests,
    organizer,
    tutor,
    intakeDraft,
    locale,
    theme,
    singleKeys,
  ] = await Promise.all([
    readSubjects(database),
    readStudySets(database),
    readTopics(database),
    readProgress(database),
    readAttempts(database),
    readOpenTests(database),
    readOrganizer(database),
    readTutor(database),
    readIntakeDraft(database),
    readSetting(database, LOCALE_SETTING),
    readSetting(database, THEME_SETTING),
    readSingleKeys(database),
  ]);
  return {
    subjects: studySubjects(subjects, studySets),
    topics,
    progress,
    attempts,
    openTests,
    organizer,
    tutor,
    intakeDraft,
    locale: isLocale(locale) ? locale : null,
    theme: isThemeChoice(theme) ? theme : null,
    singleKeys,
  };
}

/** A set of the student takes the place of the subject with the same id. */
function studySubjects(
  subjects: readonly Subject[],
  studySets: readonly StudySet[],
): readonly StudySubject[] {
  const all = [
    ...subjects.map((subject) => ({ ...subject, flashcards: [] })),
    ...studySets.map(({ subject, flashcards }) => ({ ...subject, flashcards })),
  ];
  return [...new Map(all.map((subject) => [subject.id, subject])).values()];
}

export function saveLocale(database: LocalDatabase, locale: Locale): Promise<void> {
  return saveSetting(database, LOCALE_SETTING, locale);
}

export function saveTheme(database: LocalDatabase, theme: ThemeChoice): Promise<void> {
  return saveSetting(database, THEME_SETTING, theme);
}
