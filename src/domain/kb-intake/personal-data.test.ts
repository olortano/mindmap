import { describe, expect, it } from 'vitest';
import { harmlessTexts, personalData } from '../../testing/kb-defects';
import { findPersonalData, hasSecret } from '../kb-contrib/personal-data';
import { withoutPersonalData } from './personal-data';

const clean = (text: string) => withoutPersonalData([text])[0];

it.each(personalData)('cuts the %s out of %j', (_code, text) => {
  const rest = clean(`Popyt spada.\n${text}\nCena rośnie.`) ?? '';
  expect(findPersonalData(rest)).toEqual([]);
  expect(hasSecret(rest)).toBe(false);
  expect(rest).toMatch(/^Popyt spada\.[\s\S]*Cena rośnie\.$/);
});

it.each(harmlessTexts)('keeps %j', (text) => {
  expect(clean(text)).toBe(text);
});

it('keeps every character of a formula on a line with personal data', () => {
  expect(clean('E = mc², H₀ = 70, ½, Å — jan＠example．com, ﬁn')).toBe(
    'E = mc², H₀ = 70, ½, Å — , ﬁn',
  );
  expect(clean('x² przed 600\u00AD\u00A0100\u00A0200 i H₀ po')).toBe('x² przed \u00AD i H₀ po');
});

it('keeps the line after a lecturer', () => {
  expect(clean('Prowadzący: dr Jan Testowy\nElastyczność Popytu')).toBe('\nElastyczność Popytu');
});

describe('a lecturer found with a title', () => {
  it.each([
    ['Jan Testowy powiedział', ' powiedział'],
    ['według Jana Testowego', 'według '],
    ['z JANEM TESTOWYM', 'z '],
    ['Jan\u00A0Testowy', ''],
    ['Janina Testowa-Druga', 'Janina Testowa-Druga'],
    ['Jan pyta, testowy przykład', 'Jan pyta, testowy przykład'],
  ])('is cut on every page: %j', (mention, expected) => {
    expect(withoutPersonalData([mention, 'Wykład: prof. dr hab. Jan Testowy'])).toEqual([
      expected,
      'Wykład: ',
    ]);
  });

  it('is found with a middle name and with one more word after the name', () => {
    expect(withoutPersonalData(['dr Jan Maria Testowy', 'Jan Testowy i popyt'])).toEqual([
      '',
      ' i popyt',
    ]);
    expect(withoutPersonalData(['dr Jan Testowy Ekonomia', 'Jan Testowy i popyt'])).toEqual([
      '',
      ' i popyt',
    ]);
  });

  it('does not take a surname alone or a scientist along', () => {
    const text = 'Metoda Newtona i prof. Alan Turing. Alan Turing pisał o maszynach.';
    expect(clean(text)).toBe(text);
    expect(withoutPersonalData(['dr Testowy', 'Testowy przykład'])).toEqual([
      '',
      'Testowy przykład',
    ]);
  });
});

it('cuts what meets after a cut', () => {
  expect(clean('600 100 jan@example.com200')).not.toMatch(/600/);
});

// Vitest fails a test that takes longer than 5 seconds.
it.each([
  'x',
  'dr ',
  'a@b.pl ',
  'dr Jan Testowy ',
  'data:',
  'Wykładowca:\n',
  '(',
  '1:23 ',
  '\n',
  'Wykład 3.\n',
  'Kowalski\n',
])('does not stall on 400 000 characters of %j', (unit) => {
  const text = unit.repeat(400_000 / unit.length);
  expect(() => withoutPersonalData([text])).not.toThrow();
});
