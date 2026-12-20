import { expect, it } from 'vitest';
import { countLabelLines } from './label-lines';

it.each([
  ['Krzywa popytu', 97, 1],
  ['Cena zmienia wielkość popytu', 196, 2],
  ['Odchylenie standardowe w jednostkach danych', 310, 2],
  ['Konstantynopolitańczykowianeczka', 235, 2],
  ['Krótko Konstantynopolitańczykowianeczka', 282, 3],
])('gives %s (%i px) %i lines', (label, _width, lines) => {
  expect(countLabelLines(label, 184)).toBe(lines);
});

it('leaves room for the widest letters and for symbols of a fallback font', () => {
  expect(countLabelLines('W'.repeat(26), 184)).toBeGreaterThanOrEqual(2);
  expect(countLabelLines('漢'.repeat(26), 184)).toBeGreaterThanOrEqual(2);
});

it('never ends up without a line', () => {
  expect(countLabelLines('', 184)).toBe(1);
  expect(countLabelLines('ab', 1)).toBe(2);
});
