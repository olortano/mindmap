import { expect, it } from 'vitest';
import en from './en.json';
import pl from './pl.json';
import { isLocale, translate } from './translate';

it('fills placeholders in both languages', () => {
  const values = { position: 2, total: 4 };
  expect(translate('en', 'cover.position', values)).toBe('Covered point 2 of 4');
  expect(translate('pl', 'cover.position', values)).toBe('Zakryty punkt 2 z 4');
});

it('recognizes supported locales only', () => {
  expect(isLocale('pl')).toBe(true);
  expect(isLocale('de')).toBe(false);
  expect(isLocale(null)).toBe(false);
});

it('calls the character Mistrz or Master, and by the old name nowhere', () => {
  expect(translate('pl', 'tutor.heading')).toBe('Mistrz AI');
  expect(translate('en', 'tutor.heading')).toBe('Master AI');
  const texts = [...Object.values(pl), ...Object.values(en)];
  expect(texts.filter((text) => /profess?or/i.test(text))).toEqual([]);
});
