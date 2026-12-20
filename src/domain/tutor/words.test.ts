import { describe, expect, it } from 'vitest';
import { isSameWord, type Locale, wordsOf } from './words';

const word = (text: string, locale: Locale) => {
  const [first, ...rest] = wordsOf(text, locale);
  if (first === undefined || rest.length > 0) throw new Error(`Not one word: ${text}`);
  return first;
};
const areForms = (a: string, b: string, locale: Locale) =>
  isSameWord(word(a, locale), word(b, locale), locale);

describe('Polish', () => {
  it.each([
    ['cena', 'cenie'],
    ['cena', 'cen'],
    ['cena', 'cenach'],
    ['popyt', 'popytu'],
    ['popyt', 'popycie'],
    ['koszt', 'koszcie'],
    ['krańcowy', 'krańcowego'],
    ['zmienna', 'zmiennych'],
    ['elastyczność', 'elastyczności'],
    ['linia', 'linii'],
    ['wzór', 'wzorze'],
    ['próg', 'progiem'],
    ['rozkład', 'rozkładzie'],
    ['równowaga', 'równowadze'],
    ['rynek', 'rynku'],
    ['matematyka', 'matematyce'],
    ['stopa', 'stóp'],
    ['błąd', 'błędu'],
    ['błąd', 'błędzie'],
    ['przeciętny', 'przecietnego'],
    ['mediana', 'MEDIANĘ'],
    ['mediana', 'mediane\u0328'],
  ])('%s and %s are one word', (a, b) => {
    expect([areForms(a, b, 'pl'), areForms(b, a, 'pl')]).toEqual([true, true]);
  });

  it.each([
    ['cena', 'cenzura'],
    ['cena', 'cenny'],
    ['cena', 'cennik'],
    ['koszt', 'koszyk'],
    ['popyt', 'podaż'],
    ['normalny', 'norma'],
    ['hipoteza', 'hipoteka'],
    ['wariancja', 'wariant'],
    ['wartość', 'wart'],
    ['mediana', 'media'],
    ['p', 'po'],
    ['oko', 'oku'],
    ['100', '1000'],
  ])('%s and %s are two words', (a, b) => {
    expect([areForms(a, b, 'pl'), areForms(b, a, 'pl')]).toEqual([false, false]);
  });
});

describe('English', () => {
  it.each([
    ['curve', 'curves'],
    ['loss', 'losses'],
    ['elasticity', 'elasticities'],
    ['hypothesis', 'hypotheses'],
    ['demand', "Demand's"],
    ['demand', 'demand’s'],
  ])('%s and %s are one word', (a, b) => {
    expect([areForms(a, b, 'en'), areForms(b, a, 'en')]).toEqual([true, true]);
  });

  it.each([
    ['variance', 'variant'],
    ['variance', 'variable'],
    ['the', 'they'],
    ['risk', 'risky'],
    ['cost', 'costly'],
    ['p', 'ps'],
  ])('%s and %s are two words', (a, b) => {
    expect([areForms(a, b, 'en'), areForms(b, a, 'en')]).toEqual([false, false]);
  });
});
