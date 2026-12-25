import { describe, expect, it } from 'vitest';
import { sampleSubject } from '../../testing/sample-subject';
import { seededRandom } from '../../testing/seeded-random';
import { type CivilDate, parseCivilDate, parseClockTime } from '../calendar/civil-date';
import type { Subject } from '../knowledge/subject';
import { readDatedLines } from './dated-lines';

const day = (text: string): CivilDate => {
  const date = parseCivilDate(text);
  if (date === null) throw new Error(`Not a date: ${text}`);
  return date;
};
const subject = (id: string, pl: string, en: string): Subject => ({
  ...sampleSubject(id),
  title: { pl, en },
});

const SUNDAY = day('2026-12-20');
const SUBJECTS = [
  subject('micro', 'Mikroekonomia', 'Microeconomics'),
  subject('stats', 'Statystyka', 'Statistics'),
  subject('law', 'Wstęp do prawa', 'Introduction to Law'),
];

const readAll = (text: string) => readDatedLines(text, SUBJECTS, SUNDAY);

function read(line: string) {
  const { read: drafts, unread } = readAll(line);
  expect(drafts.length + unread.length).toBe(1);
  return drafts[0]?.draft ?? unread[0]?.problem;
}
describe('whole lines', () => {
  it.each([
    ['2026-06-15 | Statystyka | egzamin | 10:00 | 45%', 'stats', 'exam', '', '10:00', 45],
    ['2026-06-15|Mikroekonomia|egzamin', 'micro', 'exam', '', null, 60],
    ['15.06.2026-Statystyka', 'stats', 'deadline', '', null, 20],
    ['Egzamin: Statystyka, 15 czerwca 2026', 'stats', 'exam', '', null, 60],
    ['Statystyka-egzamin-15.06.2026', 'stats', 'exam', '', null, 60],
    ['Łączność — kolokwium — 15 Jun 2026', null, 'test', 'Łączność', null, 40],
    ['15/06/2026\tMIKROEKONOMII\twejsciowka\tsala 5', 'micro', 'quiz', 'sala 5', null, 10],
    ['2026-06-15,10:00,Statystyka,egzamin', 'stats', 'exam', '', '10:00', 60],
    ['Statystyka:egzamin:15.06.2026:10:00', 'stats', 'exam', '', '10:00', 60],
    ['15-06-2026;Statystyka;egzamin;10:00-12:00', 'stats', 'exam', '', '10:00', 60],
    ['Statystyka (pon.) 15.06.2026 (10:00), sala 5', 'stats', 'deadline', 'sala 5', '10:00', 20],
    ['June 15, 2026: Statistics final exam at 2pm', 'stats', 'exam', '', '14:00', 60],
    ['Wstęp do prawa – zaliczenie – 15.06.2026 r., godz. 9', 'law', 'credit', '', '09:00', 50],
    [
      'Oddać esej o Szekspirze do 15.06.2026',
      null,
      'deadline',
      'Oddać esej o Szekspirze',
      null,
      20,
    ],
  ])('%s', (line, subjectId, kind, note, time, weight) => {
    expect(read(line)).toEqual({ subjectId, kind, note, date: '2026-06-15', time, weight });
  });
});

describe('the lines of a file', () => {
  it('keep the number and the text they have in an editor', () => {
    const text =
      '\uFEFFSesja letnia\r\n\r\n  - 15.06.2026 egzamin  \n-----\r| 16.06.2026 | quiz |\n';
    const { read: drafts, unread } = readAll(text);
    expect(drafts.map(({ number, text }) => [number, text])).toEqual([
      [3, '- 15.06.2026 egzamin'],
      [5, '| 16.06.2026 | quiz |'],
    ]);
    expect(unread).toEqual([{ number: 1, text: 'Sesja letnia', problem: 'no-date' }]);
  });

  it.each(['', ' \n\t\n', '---\n***\n| - |', '\uFEFF'])('%j has none', (text) => {
    expect(readAll(text)).toEqual({ read: [], unread: [] });
  });
});

describe('prefixes', () => {
  it.each(['-', '*', '•', '–', '- -', '[ ]', '[x]', '- [x]', '1.', '12.', '1)', 'a)', '- 1.'])(
    '%s is not in the title',
    (prefix) => {
      expect(read(`${prefix} 15.06.2026 esej`)).toMatchObject({ date: '2026-06-15', note: 'esej' });
      expect(read(`${prefix} esej 15.06.2026`)).toMatchObject({ date: '2026-06-15', note: 'esej' });
    },
  );

  it.each([
    ['15. czerwca 2026 esej', '2026-06-15', 'esej'],
    ['15. 06. 2026 esej', '2026-06-15', 'esej'],
    ['1. 15. 06. 2026 esej', '2026-06-15', 'esej'],
    ['1. June 15, 2026 esej', '2026-06-15', 'esej'],
    ['2. termin egzaminu 15.06.2026', '2026-06-15', '2.'],
  ])('%s', (line, date, note) => {
    expect(read(line)).toMatchObject({ date, note });
  });
});

describe('dates', () => {
  it.each([
    ['2026-06-15', '2026-06-15'],
    ['15.06.2026', '2026-06-15'],
    ['15.6.2026', '2026-06-15'],
    ['15/06/2026', '2026-06-15'],
    ['15-06-2026', '2026-06-15'],
    ['15.06.26', '2026-06-15'],
    ['15.06.2026r.', '2026-06-15'],
    ['15.06.2026 r.', '2026-06-15'],
    ['15 czerwca 2026', '2026-06-15'],
    ['15 CZERWCA 2026 r.', '2026-06-15'],
    ['15 cze 2026', '2026-06-15'],
    ['3 pazdziernika 2026', '2026-10-03'],
    ['3 października 2026', '2026-10-03'],
    ['15 Jun 2026', '2026-06-15'],
    ['June 15, 2026', '2026-06-15'],
    ['15th of June 2026', '2026-06-15'],
    ['15.06', '2027-06-15'],
    ['15/06', '2027-06-15'],
    ['15 czerwca', '2027-06-15'],
    ['Jun 15', '2027-06-15'],
    ['20.12', '2026-12-20'],
    ['19.12', '2027-12-19'],
    ['29.02', '2028-02-29'],
    ['1.01.2001', '2001-01-01'],
    ['pon. 15.06.2026', '2026-06-15'],
    ['15.06.2026 (poniedziałek)', '2026-06-15'],
    ['Mon, 15 Jun 2026', '2026-06-15'],
  ])('%s is %s', (text, date) => {
    expect(read(`${text} | esej`)).toMatchObject({ date, note: 'esej' });
    expect(read(`esej | ${text}`)).toMatchObject({ date, note: 'esej' });
  });

  it.each([
    ['15.06.2026 Egzamin, rozdziały 1.2', '2026-06-15', 'rozdziały 1.2'],
    ['Egzamin, rozdziały 1.2, 15.06.2026', '2026-06-15', 'rozdziały 1.2'],
    ['15.06.2026 egzamin, wersja 2.0', '2026-06-15', 'wersja 2.0'],
    ['15.06 egzamin, rozdział 1.2', '2027-06-15', 'rozdział 1.2'],
    ['wt. 15.06 egzamin, rozdział 1.2', '2027-06-15', 'rozdział 1.2'],
    ['15.06.2026 egzamin, powtórka jutro', '2026-06-15', 'powtórka jutro'],
    ['Kolokwium 2 - 15.06.2026', '2026-06-15', '2'],
    ['Projekt 1 do 15.06.2026', '2026-06-15', '1'],
    ['egzamin, sala 12, 15.06.2026', '2026-06-15', 'sala 12'],
    ['Kolokwium cz. II 15.06.2026', '2026-06-15', 'cz. II'],
  ])('%s has one date', (line, date, note) => {
    expect(read(line)).toMatchObject({ date, note });
  });

  it.each([
    '15-17.06.2026 sesja',
    '15–17.06 sesja',
    '15 - 17.06.2026 sesja',
    'sesja 15-17 czerwca 2026',
    'sesja 15 - 17 czerwca 2026',
    'sesja June 15-17, 2026',
    'sesja od 5 do 7 czerwca 2026',
    'sesja 15.06-17.06.2026',
    'sesja 15.06 - 17.06.2026',
    'sesja 15.06.2026 - 17.06.2026',
    'sesja 2026-06-15 do 2026-06-17',
    '15 i 16 czerwca 2026 sesja',
    '15, 16 czerwca 2026 sesja',
    '15.06, 17.06.2026 sesja',
    'Egzamin 15.06 rozdział 1.2',
    'Egzamin 15.06 lub 16.06',
  ])('%s has several', (line) => {
    expect(read(line)).toBe('several-dates');
  });
});

describe('separators', () => {
  it.each(['|', '-', '–', '—', ':', ';', ',', '\t'])('%j stands with or without spaces', (mark) => {
    const fields = ['2026-06-15', 'Mikroekonomia', 'egzamin', '10:00'];
    const expected = {
      subjectId: 'micro',
      kind: 'exam',
      date: '2026-06-15',
      time: '10:00',
      note: '',
    };
    expect(read(fields.join(` ${mark} `))).toMatchObject(expected);
    expect(read(fields.join(mark))).toMatchObject(expected);
    expect(read(fields.toReversed().join(` ${mark} `))).toMatchObject(expected);
    expect(read(fields.toReversed().join(mark))).toMatchObject(expected);
  });

  it.each([
    ['e-commerce kolokwium 15.06.2026', 'e-commerce'],
    ['15.06.2026-e-commerce-egzamin', 'e-commerce'],
    ['15.06.2026 egzamin 3-osobowy', '3-osobowy'],
    ['15.06.2026 rozdziały 1-3', 'rozdziały 1-3'],
    ['15.06.2026 zadania 1,2,3', 'zadania 1,2,3'],
    ['15.06.2026 https://example.com/a', 'https://example.com/a'],
    ['15.06.2026 test-driven development', 'test-driven development'],
  ])('%s keeps its words whole', (line, note) => {
    expect(read(line)).toMatchObject({ date: '2026-06-15', note });
  });
});

describe('kinds', () => {
  it.each([
    ['egzamin', 'exam', ''],
    ['EXAM', 'exam', ''],
    ['kolokwium', 'test', ''],
    ['test', 'test', ''],
    ['quiz', 'quiz', ''],
    ['projekt', 'project', ''],
    ['project', 'project', ''],
    ['zaliczenie', 'credit', ''],
    ['Prezentacja', 'project', 'Prezentacja'],
    ['termin prezentacji', 'project', 'prezentacji'],
    ['presentation', 'project', 'presentation'],
    ['prezentacja projektu', 'project', 'prezentacja projektu'],
    ['egzamin i prezentacja', 'exam', 'i prezentacja'],
    ['esej', 'deadline', 'esej'],
  ])('%s is a %s', (words, kind, note) => {
    expect(read(`15.06.2026 ${words}`)).toMatchObject({ kind, note });
  });
});

describe('the title', () => {
  it.each([
    ['rozdz. 1 | egzamin | sala 5 | 15.06.2026', 'rozdz. 1 | sala 5'],
    ['15.06.2026 | | egzamin | - | sala 1 |', 'sala 1'],
    ['Oddać esej, 15.06.2026 - dziekanat', 'Oddać esej, dziekanat'],
    ['Popyt (egzamin) [15.06.2026] ()', 'Popyt'],
    ['Popyt (część (druga), pon.) 15.06.2026', 'Popyt (część (druga))'],
    ['Granice f(x) i g(x), 15.06.2026', 'Granice f(x) i g(x)'],
    ['15.06.2026: Łódź – ŻÓŁĆ', 'Łódź – ŻÓŁĆ'],
    ['Statystyka: statystyki opisowe 15.06.2026', 'statystyki opisowe'],
    ['Mikroekonomia (Microeconomics) - Popyt - 15.06.2026', 'Popyt'],
    ['Filozofia 15.06.2026', 'Filozofia'],
    ['15.06.2026', ''],
  ])('of %s', (line, note) => {
    expect(read(line)).toMatchObject({ note });
  });

  it('has at most 120 characters and no half of an emoji', () => {
    expect(read(`15.06.2026 ${'a'.repeat(120)}`)).toMatchObject({ note: 'a'.repeat(120) });
    expect(read(`15.06.2026 ${'a'.repeat(121)}`)).toMatchObject({ note: `${'a'.repeat(119)}…` });
    expect(read(`15.06.2026 ${'a'.repeat(118)}🎓🎓`)).toMatchObject({
      note: `${'a'.repeat(118)}…`,
    });
  });
});

describe('problems', () => {
  it.each([
    ['mikro kolokwium', 'no-date'],
    ['egzamin jutro', 'no-date'],
    ['egzamin za 3 dni', 'no-date'],
    ['egzamin w piątek o 10:00', 'no-date'],
    ['Konsultacje 10:00 12:00', 'no-date'],
    ['Rok 2026', 'no-date'],
    ['31.02.2026 egzamin', 'bad-date'],
    ['2026-13-01 egzamin', 'bad-date'],
    ['31-04-2026 egzamin', 'bad-date'],
    ['45 czerwca egzamin', 'bad-date'],
    ['15.06.2026 egzamin 25:00', 'bad-time'],
    ['15.06.2026 egzamin 10:00 12:00', 'bad-time'],
    ['15.06.2026 egzamin 130%', 'bad-weight'],
    ['15.06.2026 egzamin 20% 30%', 'bad-weight'],
    ['wtorek 15.06.2026 egzamin', 'weekday-mismatch'],
    ['15.06.2026 (wt.) egzamin', 'weekday-mismatch'],
    ['Wtorek | Statystyka | 15.06.2026', 'weekday-mismatch'],
  ])('%s: %s', (line, problem) => {
    expect(read(line)).toBe(problem);
  });
});

it('puts every line in one list, with a real date and a clean title, for any text', () => {
  const pieces = (
    'mikro Statystyka egzamin kolokwium prezentacja termin pt śr. poniedziałek jutro za 3 dni 15.06.2026 ' +
    '2026-06-15 15-06-2026 31.02.2026 15.06 1.2 15 17 czerwca June 2026 r. 10:00 10:00-12:00 14.30 o 30% do i ' +
    'esej e-commerce f(x) | - – — : ; , . ( ) [ ] [x] 1. a) * • / \\ + ? ^ $ ½ ² ´ İ ß \u0301 \u0000 🎓 ٣ __proto__'
  ).split(' ');
  const gaps = [' ', ' ', ' ', '', '', '|', '-', ',', '\t', '\n', '\r\n'];
  const random = seededRandom(20_260_615);
  const pick = (from: readonly string[]) => from[Math.floor(random() * from.length)] ?? '';
  let count = 0;
  for (let round = 0; round < 10_000; round += 1) {
    const text = Array.from({ length: 8 }, () => pick(pieces) + pick(gaps)).join('');
    const { read: drafts, unread } = readAll(text);
    const lines = text.split(/\r\n|\n|\r/);
    const numbers = [...drafts, ...unread].map(({ number }) => number).sort((a, b) => a - b);
    const expected = lines.flatMap((line, index) =>
      /[\p{L}\p{N}]/u.test(line) ? [index + 1] : [],
    );
    expect(numbers, JSON.stringify(text)).toEqual(expected);
    for (const { number, text: original, draft } of drafts) {
      count += 1;
      const isGood =
        original === lines[number - 1]?.trim() &&
        parseCivilDate(draft.date) === draft.date &&
        (draft.time === null || parseClockTime(draft.time) === draft.time) &&
        draft.note === draft.note.trim() &&
        !/^[\p{Pd},;:|]( |$)|[,;:|]$|\(\)|\[\]|\| \|/u.test(draft.note);
      if (!isGood) throw new Error(`${JSON.stringify(original)} gave ${JSON.stringify(draft)}`);
    }
  }
  expect(count).toBeGreaterThan(1000);
});

const LONGEST_FILE = 512 * 1024;
/** The slowest piece takes 4 to 6 seconds on the CI runner. */
const SOON = 15_000;
const fill = (piece: string) => piece.repeat(Math.ceil(LONGEST_FILE / piece.length));

it(
  'reads a long file soon',
  () => {
    const line = '15.06.2026 | Statystyka | egzamin | 10:00\n';
    expect(readAll(fill(line)).read.length).toBeGreaterThan(12_000);
  },
  SOON,
);

it.each([
  'a',
  '1',
  'a-',
  '1.',
  '1-',
  '- ',
  '( ',
  ' ',
  '\u0301',
  'egzamin ',
  'stat-egzamin ',
  'mikro a ',
  '15.06.2026 a pn ',
  '15 - 17.06.2026 ',
])(
  'reads one long line of %j soon',
  (piece) => {
    const { read: drafts, unread } = readAll(`15.06.2026 ${fill(piece)}`);
    expect(drafts.length + unread.length).toBe(1);
  },
  SOON,
);
