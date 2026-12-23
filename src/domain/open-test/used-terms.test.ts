import { expect, it } from 'vitest';
import { usedTerms } from './used-terms';

it.each([
  ['another form', 'pl', 'popyt', 'O popycie decyduje cena.', true],
  [
    'several words in another order',
    'pl',
    'elastyczność cenowa popytu',
    'Popyt ma cenową elastyczność.',
    true,
  ],
  ['only a part of the words', 'pl', 'elastyczność cenowa', 'Elastyczność to miara.', false],
  ['a longer word that begins the same', 'pl', 'cena', 'Cennik wisi na ścianie.', false],
  ['another word', 'en', 'demand', 'Supply grows.', false],
  ['a plural', 'en', 'price elasticity', 'Elasticities of prices.', true],
  ['an empty answer', 'en', 'demand', '', false],
  ['a term without a word', 'en', '…', 'Demand… falls.', false],
] as const)('%s', (_name, locale, term, answer, isUsed) => {
  expect(usedTerms([term], answer, locale)).toEqual([{ term, isUsed }]);
});

it('keeps the order of the terms', () => {
  expect(usedTerms(['podaż', 'popyt'], 'Popyt.', 'pl').map(({ isUsed }) => isUsed)).toEqual([
    false,
    true,
  ]);
});
