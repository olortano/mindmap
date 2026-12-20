import en from './en.json';
import pl from './pl.json';

export type MessageKey = keyof typeof en;

const CATALOGS = { en, pl } satisfies Record<string, Record<MessageKey, string>>;

export type Locale = keyof typeof CATALOGS;

export const LOCALES = Object.keys(CATALOGS) as Locale[];

export function isLocale(value: unknown): value is Locale {
  return LOCALES.some((locale) => locale === value);
}

export function translate(
  locale: Locale,
  key: MessageKey,
  values: Record<string, string | number> = {},
): string {
  return CATALOGS[locale][key].replace(/\{\{(\w+)\}\}/g, (placeholder, name: string) =>
    String(values[name] ?? placeholder),
  );
}
