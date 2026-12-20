import { expect, it } from 'vitest';
import { sampleSubject } from '../../testing/sample-subject';
import { searchSubject } from './search';

const sourceRef = { type: 'own-words', note: 'Written for tests.' } as const;
const node = (id: string, pl: string, en: string, parentId: string | null = 'root') => ({
  id,
  label: { pl, en },
  parentId,
});
const term = (id: string, name: string, definition: string) => ({
  id,
  term: { pl: name, en: `${name} (en)` },
  definition: { pl: definition, en: definition },
  sourceRef,
});

const subject = {
  ...sampleSubject(),
  mindMap: {
    nodes: [
      node('root', 'Rynek', 'Market', null),
      node('low', 'Współczynnik niskiej ceny', 'Low price factor'),
      node('price', 'Cena równowagi', 'Equilibrium price'),
      node('null', 'H₀ zawiera znak równości', 'H₀ contains the equality'),
      node('lodz', 'Łódź i żagiel', 'Boat and sail'),
    ],
  },
  glossary: [
    term('shortage', 'niedobór', 'Cena jest za niska, żeby starczyło dla wszystkich.'),
    term('ceiling', 'cena maksymalna', 'Najwyższa dozwolona kwota.'),
  ],
};

const idsOf = (query: string, locale: 'pl' | 'en' = 'pl') =>
  searchSubject(subject, query, locale).map((hit) =>
    hit.kind === 'node' ? hit.node.id : hit.term.id,
  );

it('puts names that start with the query first, then word starts, then the rest', () => {
  expect(idsOf('cen')).toEqual(['price', 'ceiling', 'low', 'shortage']);
});

it.each([
  ['lodz', ['lodz']],
  ['ŁÓDŹ', ['lodz']],
  ['h0', ['null']],
  ['  rownowagi   cena ', ['price']],
  ['cena starczylo', ['shortage']],
  ['cena łódź', []],
  ['   ', []],
  ['(.*', []],
])('finds %j', (query, expected) => {
  expect(idsOf(query)).toEqual(expected);
});

it('searches in the language of the interface only', () => {
  expect(idsOf('boat', 'en')).toEqual(['lodz']);
  expect(idsOf('boat', 'pl')).toEqual([]);
});
