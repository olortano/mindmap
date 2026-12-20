import { expect, it } from 'vitest';
import { isLocale, translate } from './translate';

it('fills placeholders in both languages', () => {
  expect(translate('en', 'database.ready', { version: 1 })).toContain('(schema version 1)');
  expect(translate('pl', 'database.ready', { version: 1 })).toContain('(wersja schematu 1)');
});

it('recognizes supported locales only', () => {
  expect(isLocale('pl')).toBe(true);
  expect(isLocale('de')).toBe(false);
  expect(isLocale(null)).toBe(false);
});
