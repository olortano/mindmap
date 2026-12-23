import { describe, expect, it } from 'vitest';
import { addedNumbers, checkDetails } from './map-details';
import { type MapNote, noteProblems } from './map-note';
import type { MaterialPart, Place } from './place';

const slide = (number: number): Place => ({ kind: 'slide', file: 'spolka.pptx', number });
const note = (title: string, text: string, number = 1, children: readonly MapNote[] = []) => ({
  id: title.toLowerCase(),
  title: { pl: title, en: title },
  note: { pl: text, en: text },
  places: [slide(number)],
  children,
});

describe('a single node', () => {
  it.each([
    ['Slajd 5: Rodzaje popytu', 'Popyt krajowy i zagraniczny.', ['slide-title']],
    ['Slajdy 5–8', 'Popyt krajowy i zagraniczny.', ['slide-title']],
    ['Kapitał', '', ['no-note']],
    ['Kapitał zakładowy', 'Kapitał zakładowy.', ['repeats-title']],
    ['Filary', '1. Popyt krajowy; 2.', ['cut-off']],
    ['Filary', 'Pierwszy filar to…', ['cut-off']],
    ['Slajdy w prezentacji', 'Mają najwyżej 5 punktów.', []],
    ['Kapitał zakładowy', 'Co najmniej 5000 zł.', []],
  ])('%s: "%s"', (title, text, problems) => {
    expect(noteProblems(note(title, text))).toEqual(problems);
  });

  it('must say where it is from', () => {
    expect(noteProblems({ ...note('Kapitał', 'Co najmniej 5000 zł.'), places: [] })).toEqual([
      'no-source',
    ]);
  });
});

const parts: readonly MaterialPart[] = [
  {
    place: slide(1),
    title: 'Założenie spółki',
    text: '1. Kapitał zakładowy wynosi co najmniej 5 000 zł\n2. Zgłoszenie do rejestru w ciągu 6 miesięcy',
  },
];

describe('the details of the material', () => {
  const held = (...notes: readonly MapNote[]) =>
    checkDetails(parts, notes, 0.6).map(({ holder }) => holder?.id ?? null);

  it('are found in a title, a note or a node below, with the node that holds them', () => {
    const map = note('Założenie spółki', 'Dwa warunki.', 1, [
      note('Kapitał', 'Zakładowy kapitał ma co najmniej 5000 zł.'),
      note('Rejestr', 'Zgłoszenie do rejestru: w ciągu 6 miesięcy.'),
    ]);
    expect(held(map)).toEqual(['założenie spółki', 'kapitał', 'rejestr']);
  });

  it('are missing without their number, without their words, or under another slide', () => {
    const title = note('Założenie spółki', 'Dwa warunki.');
    expect(held(title, note('Kapitał', 'Kapitał zakładowy ma minimum.'))).toEqual([
      'założenie spółki',
      null,
      null,
    ]);
    expect(
      held(title, note('Rejestr', 'Zgłoszenie do rejestru w ciągu 6 miesięcy.', 2)).at(-1),
    ).toBeNull();
  });

  it('skip the numbers of cards and of the slide, but keep a number that stands alone', () => {
    const cards = [{ place: slide(9), title: null, text: 'Audyt\n1\nFrazy\n2\n\n100\nzakupów\n9' }];
    expect(checkDetails(cards, [], 1).map(({ text }) => text)).toEqual([
      'Audyt',
      'Frazy',
      '100',
      'zakupów',
    ]);
  });
});

it('reports a number that the material does not have', () => {
  const notes = [note('Kapitał', 'Co najmniej 5000 zł, a w akcyjnej 100 000 zł.')];
  expect(addedNumbers(parts, notes).map(({ number }) => number)).toEqual(['100000']);
});

describe('a number that a PDF split between two lines', () => {
  const split = (...lines: readonly string[]) => [
    { place: slide(3), title: null, text: lines.join('\n') },
  ];

  it('is one number with both of them', () => {
    const material = split('Limit wynosi 200', '000 euro rocznie, a składka 2', '436 zł');
    const notes = [note('Limit', 'Limit wynosi 200 000 euro rocznie, a składka 2 436 zł.', 3)];
    expect(checkDetails(material, notes, 1).map(({ holder }) => holder?.id)).toEqual(['limit']);
    expect(addedNumbers(material, notes)).toEqual([]);
  });

  it('is not any other number at the start of the next line', () => {
    const material = split('Limit wynosi 200', '150 osób', 'Rok 2026', '000 zł');
    expect(checkDetails(material, [], 1)).toHaveLength(4);
    const notes = [note('Limit', 'Wynosi 200 150.', 3)];
    expect(addedNumbers(material, notes).map(({ number }) => number)).toEqual(['200150']);
  });
});
