import { isLocale, type Locale } from '../i18n/translate';
import { type LocalDatabase, openDatabase, readSchemaVersion } from '../storage/database';
import { readSetting, saveSetting } from '../storage/settings';

const LOCALE_SETTING = 'locale';

export interface Session {
  readonly database: LocalDatabase;
  readonly schemaVersion: number;
  readonly savedLocale: Locale | null;
}

export async function openSession(): Promise<Session> {
  const database = await openDatabase();
  const savedLocale = await readSetting(database, LOCALE_SETTING);
  return {
    database,
    schemaVersion: await readSchemaVersion(database),
    savedLocale: isLocale(savedLocale) ? savedLocale : null,
  };
}

export function saveLocale({ database }: Session, locale: Locale): Promise<void> {
  return saveSetting(database, LOCALE_SETTING, locale);
}
