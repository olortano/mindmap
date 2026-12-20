import { describe, expect, it } from 'vitest';
import type { GlossaryTerm } from '../knowledge/subject';
import { findTerms } from './glossary-terms';
import type { Locale } from './words';

const term = (id: string, pl: string, en: string): GlossaryTerm => ({
  id,
  term: { pl, en },
  definition: { pl: `${pl}: definicja`, en: `${en}: definition` },
  sourceRef: { type: 'own-words', note: 'Written for tests.' },
});

// The names of the starter glossaries.
const MICROECONOMICS = [
  term('demand', 'popyt', 'demand'),
  term('equilibrium-price', 'cena równowagi', 'equilibrium price'),
  term('shortage', 'niedobór', 'shortage'),
  term('price-elasticity-of-demand', 'elastyczność cenowa popytu', 'price elasticity of demand'),
  term('midpoint-formula', 'wzór łukowy', 'midpoint formula'),
  term('budget-line', 'linia budżetu', 'budget line'),
  term('indifference-curve', 'krzywa obojętności', 'indifference curve'),
  term('mrs', 'krańcowa stopa substytucji', 'marginal rate of substitution'),
  term('marginal-cost', 'koszt krańcowy', 'marginal cost'),
  term('average-variable-cost', 'przeciętny koszt zmienny', 'average variable cost'),
  term('economic-profit', 'zysk ekonomiczny', 'economic profit'),
  term('break-even-point', 'próg rentowności', 'break-even point'),
];
const STATISTICS = [
  term('median', 'mediana', 'median'),
  term('variance', 'wariancja', 'variance'),
  term('standard-deviation', 'odchylenie standardowe', 'standard deviation'),
  term('random-variable', 'zmienna losowa', 'random variable'),
  term('expected-value', 'wartość oczekiwana', 'expected value'),
  term('binomial-distribution', 'rozkład dwumianowy', 'binomial distribution'),
  term('normal-distribution', 'rozkład normalny', 'normal distribution'),
  term('standard-error', 'błąd standardowy', 'standard error'),
  term('confidence-level', 'poziom ufności', 'confidence level'),
  term('null-hypothesis', 'hipoteza zerowa', 'null hypothesis'),
  term('significance-level', 'poziom istotności', 'significance level'),
  term('p-value', 'wartość p', 'p-value'),
];

/** The clickable words with the term behind each of them. */
const linksIn = (text: string, locale: Locale, glossary: readonly GlossaryTerm[]) =>
  findTerms(text, glossary, locale).map(({ termId, start, end }) => [
    termId,
    text.slice(start, end),
  ]);

it.each([
  ['O elastyczności cenowej popytu.', 'price-elasticity-of-demand', 'elastyczności cenowej popytu'],
  ['Wzrost kosztu krańcowego', 'marginal-cost', 'kosztu krańcowego'],
  ['Mowa o popycie', 'demand', 'popycie'],
  ['poniżej cen równowagi', 'equilibrium-price', 'cen równowagi'],
  ['PRZECIĘTNYM KOSZTEM ZMIENNYM', 'average-variable-cost', 'PRZECIĘTNYM KOSZTEM ZMIENNYM'],
  ['na linii budżetu', 'budget-line', 'linii budżetu'],
  ['przecietny koszt zmienny', 'average-variable-cost', 'przecietny koszt zmienny'],
])('links the Polish microeconomics term in "%s"', (text, id, words) => {
  expect(linksIn(text, 'pl', MICROECONOMICS)).toEqual([[id, words]]);
});

it.each([
  ['Bez błędu standardowego.', 'standard-error', 'błędu standardowego'],
  ['w rozkładzie dwumianowym', 'binomial-distribution', 'rozkładzie dwumianowym'],
  ['odrzucamy hipotezę zerową', 'null-hypothesis', 'hipotezę zerową'],
  ['przy wartości p równej 0,03', 'p-value', 'wartości p'],
  ['Dwie wariancje', 'variance', 'wariancje'],
])('links the Polish statistics term in "%s"', (text, id, words) => {
  expect(linksIn(text, 'pl', STATISTICS)).toEqual([[id, words]]);
});

it.each([
  ['Draw two indifference curves', MICROECONOMICS, 'indifference-curve', 'indifference curves'],
  ['the break even points', MICROECONOMICS, 'break-even-point', 'break even points'],
  ['Compare null hypotheses', STATISTICS, 'null-hypothesis', 'null hypotheses'],
  ['Small p\u2011values', STATISTICS, 'p-value', 'p\u2011values'],
])('links the English term in "%s"', (text, glossary, id, words) => {
  expect(linksIn(text, 'en', glossary)).toEqual([[id, words]]);
});

it.each([
  ['Cenzura i cenny towar', 'pl', MICROECONOMICS],
  ['koszt, a krańcowy zysk', 'pl', MICROECONOMICS],
  ['koszt. Krańcowy punkt', 'pl', MICROECONOMICS],
  ['wartość popytu', 'pl', STATISTICS],
  ['Wariant i media', 'pl', STATISTICS],
  ['poziom wody', 'pl', STATISTICS],
  ['A variant of the p test', 'en', STATISTICS],
  ['price / elasticity of supply', 'en', MICROECONOMICS],
  ['', 'pl', MICROECONOMICS],
] as const)('links nothing in "%s"', (text, locale, glossary) => {
  expect(linksIn(text, locale, glossary)).toEqual([]);
});

describe('positions', () => {
  it('count characters of the original text, which folding makes shorter or longer', () => {
    const text = 'Zło\u0301ż H₀ i ½ 🙂: wzo\u0301r ł\u0328ukowy, a potem **niedobo\u0301r**';
    expect(linksIn(text, 'pl', MICROECONOMICS)).toEqual([
      ['midpoint-formula', 'wzo\u0301r ł\u0328ukowy'],
      ['shortage', 'niedobo\u0301r'],
    ]);
  });

  it('span a line break and several spaces inside a term', () => {
    expect(linksIn('koszt\r\n  krańcowy', 'pl', MICROECONOMICS)).toEqual([
      ['marginal-cost', 'koszt\r\n  krańcowy'],
    ]);
  });

  it('come in the order of the text, with every mention', () => {
    const text = 'Popyt, niedobór i elastyczność cenowa popytu zmieniają popyt.';
    expect(linksIn(text, 'pl', MICROECONOMICS)).toEqual([
      ['demand', 'Popyt'],
      ['shortage', 'niedobór'],
      ['price-elasticity-of-demand', 'elastyczność cenowa popytu'],
      ['demand', 'popyt'],
    ]);
  });
});

it('prefers the longest term wherever terms overlap', () => {
  const glossary = [
    term('a', 'koszt stały', 'fixed cost'),
    term('b', 'stały dochód konsumenta', 'steady consumer income'),
  ];
  expect(linksIn('koszt stały dochód konsumenta', 'pl', glossary)).toEqual([
    ['b', 'stały dochód konsumenta'],
  ]);
});
