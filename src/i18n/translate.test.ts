import { expect, it } from 'vitest';
import { isLocale, translate } from './translate';

it('fills placeholders in both languages', () => {
  const values = { mastered: 2, total: 4 };
  expect(translate('en', 'subjects.mastered', values)).toBe('Mastered: 2 of 4');
  expect(translate('pl', 'subjects.mastered', values)).toBe('Opanowane: 2 z 4');
});

it('recognizes supported locales only', () => {
  expect(isLocale('pl')).toBe(true);
  expect(isLocale('de')).toBe(false);
  expect(isLocale(null)).toBe(false);
});
