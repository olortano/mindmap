import type { ExerciseAttempt } from '../domain/exercises/attempt';
import type { Subject } from '../domain/knowledge/subject';
import type { Organizer } from '../domain/organizer/entry';
import type { CardProgress } from '../domain/progress/card-progress';
import type { TutorData } from '../domain/tutor/thread';
import { isLocale, type Locale } from '../i18n/translate';
import { starterSubjects } from '../kb/starter-subjects';
import { readAttempts } from '../storage/attempts';
import { type LocalDatabase, openDatabase } from '../storage/database';
import { readOrganizer } from '../storage/organizer';
import { readProgress } from '../storage/progress';
import { readSetting, readSingleKeys, saveSetting } from '../storage/settings';
import { readSubjects, saveStarterSubjects } from '../storage/subjects';
import { readTutor } from '../storage/tutor';
import { isTheme, type Theme } from './theme';

const LOCALE_SETTING = 'locale';
const THEME_SETTING = 'theme';

export interface SavedData {
  readonly subjects: readonly Subject[];
  readonly progress: readonly CardProgress[];
  readonly attempts: readonly ExerciseAttempt[];
  readonly organizer: Organizer;
  /** The provider and the conversations. API keys are in the OS keychain, never here. */
  readonly tutor: TutorData;
  /** Null follows the system. */
  readonly locale: Locale | null;
  /** Null follows the system. */
  readonly theme: Theme | null;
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
  const [subjects, progress, attempts, organizer, tutor, locale, theme, singleKeys] =
    await Promise.all([
      readSubjects(database),
      readProgress(database),
      readAttempts(database),
      readOrganizer(database),
      readTutor(database),
      readSetting(database, LOCALE_SETTING),
      readSetting(database, THEME_SETTING),
      readSingleKeys(database),
    ]);
  return {
    subjects,
    progress,
    attempts,
    organizer,
    tutor,
    locale: isLocale(locale) ? locale : null,
    theme: isTheme(theme) ? theme : null,
    singleKeys,
  };
}

export function saveLocale(database: LocalDatabase, locale: Locale): Promise<void> {
  return saveSetting(database, LOCALE_SETTING, locale);
}

export function saveTheme(database: LocalDatabase, theme: Theme): Promise<void> {
  return saveSetting(database, THEME_SETTING, theme);
}
