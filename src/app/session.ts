import type { Subject } from '../domain/knowledge/subject';
import type { TopicProgress } from '../domain/progress/topic-progress';
import { isLocale, type Locale } from '../i18n/translate';
import { starterSubjects } from '../kb/starter-subjects';
import { type LocalDatabase, openDatabase } from '../storage/database';
import { readProgress } from '../storage/progress';
import { readSetting, saveSetting } from '../storage/settings';
import { readSubjects, saveStarterSubjects } from '../storage/subjects';
import { isTheme, type Theme } from './theme';

const LOCALE_SETTING = 'locale';
const THEME_SETTING = 'theme';

/** A null preference means the app follows the system. */
export interface SavedData {
  readonly subjects: readonly Subject[];
  readonly progress: readonly TopicProgress[];
  readonly locale: Locale | null;
  readonly theme: Theme | null;
}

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
  const [subjects, progress, locale, theme] = await Promise.all([
    readSubjects(database),
    readProgress(database),
    readSetting(database, LOCALE_SETTING),
    readSetting(database, THEME_SETTING),
  ]);
  return {
    subjects,
    progress,
    locale: isLocale(locale) ? locale : null,
    theme: isTheme(theme) ? theme : null,
  };
}

export function saveLocale(database: LocalDatabase, locale: Locale): Promise<void> {
  return saveSetting(database, LOCALE_SETTING, locale);
}

export function saveTheme(database: LocalDatabase, theme: Theme): Promise<void> {
  return saveSetting(database, THEME_SETTING, theme);
}
