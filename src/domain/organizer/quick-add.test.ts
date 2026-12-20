import { describe, expect, it } from 'vitest';
import { sampleSubject } from '../../testing/sample-subject';
import { seededRandom } from '../../testing/seeded-random';
import { type Moment, parseCivilDate, parseClockTime } from '../calendar/civil-date';
import type { Subject } from '../knowledge/subject';
import { parseQuickAdd, type QuickAddResult } from './quick-add';

const at = (text: string): Moment => {
  const date = parseCivilDate(text.slice(0, 10));
  const time = parseClockTime(text.slice(11));
  if (date === null || time === null) throw new Error(`Not a moment: ${text}`);
  return { date, time };
};
const subject = (id: string, pl: string, en: string): Subject => ({
  ...sampleSubject(id),
  title: { pl, en },
});

const SUNDAY_NOON = at('2026-12-20T12:00');
const micro = subject('micro', 'Mikroekonomia', 'Microeconomics');
const stats = subject('stats', 'Statystyka', 'Statistics');

const parse = (text: string, now = SUNDAY_NOON, subjects = [micro, stats]): QuickAddResult =>
  parseQuickAdd(text, subjects, now);

function summary(result: QuickAddResult): string {
  if (!result.ok) return result.problem;
  const { date, time } = result.draft;
  return time === null ? date : `${date} ${time}`;
}

describe('whole lines', () => {
  it.each([
    ['mikro kolokwium pt 10:00', 'micro', 'test', '', '2026-12-25', '10:00', 40],
    ['stats exam Fri 14:30', 'stats', 'exam', '', '2026-12-25', '14:30', 60],
    ['zarządzanie egzamin 11.01 9:00', null, 'exam', 'zarządzanie', '2027-01-11', '09:00', 60],
    ['kolokwium z mikroekonomii w piątek o 10', 'micro', 'test', '', '2026-12-25', '10:00', 40],
    ['micro midterm on Friday at 10am', 'micro', 'test', '', '2026-12-25', '10:00', 40],
    ['Egzamin ze statystyki, w dniu 1 lutego 2027 r.', 'stats', 'exam', '', '2027-02-01', null, 60],
    ['project in statistics by the 5th of January', 'stats', 'project', '', '2027-01-05', null, 30],
    ['stats kolokwium next Friday o 8:15 30%', 'stats', 'test', '', '2026-12-25', '08:15', 30],
    ['oddać esej jutro', null, 'deadline', 'oddać esej', '2026-12-21', null, 20],
    ['mikro kolokwium 2 pt 10:00', 'micro', 'test', '2', '2026-12-25', '10:00', 40],
    ['mikro kolokwium cz. 2 pt 10:00', 'micro', 'test', 'cz. 2', '2026-12-25', '10:00', 40],
    ['koło z mikro w ten piątek o 10', 'micro', 'test', '', '2026-12-25', '10:00', 40],
    ['oddać esej do jutra', null, 'deadline', 'oddać esej', '2026-12-21', null, 20],
    ['II termin egzaminu ze statystyki 20.01', 'stats', 'exam', 'II', '2027-01-20', null, 60],
    ['deadline for stats project Jan 15', 'stats', 'project', '', '2027-01-15', null, 30],
    ['stats exam this Friday 14:30-16:00', 'stats', 'exam', '', '2026-12-25', '14:30', 60],
  ])('%s', (text, subjectId, kind, note, date, time, weight) => {
    expect(parse(text)).toEqual({
      ok: true,
      draft: { subjectId, kind, note, date, time, weight },
    });
  });
});

describe('weekdays', () => {
  it.each([
    ['2026-12-21', 'pn pon poniedziałek poniedziałku PN. mon Monday'],
    ['2026-12-22', 'wt wtorek wtorku tue tues Tuesday'],
    ['2026-12-23', 'śr sr śro środa środę sroda wed Wednesday'],
    ['2026-12-24', 'cz cz. czw czwartek czwartku thu thur thurs Thursday'],
    ['2026-12-25', 'pt PT. pia piątek piatek piątku, fri FRI Friday'],
    ['2026-12-26', 'so sob sobota sobotę sat Saturday'],
    ['2026-12-20', 'nd ndz niedz niedziela niedzielę sun Sunday'],
  ])('%s: %s', (date, names) => {
    expect(names.split(' ').map((name) => summary(parse(`quiz ${name}`)))).toEqual(
      names.split(' ').map(() => date),
    );
  });

  it.each([
    ['pt 10:00', '2026-12-18T08:00', '2026-12-18 10:00'],
    ['pt 10:00', '2026-12-18T10:00', '2026-12-18 10:00'],
    ['pt 10:00', '2026-12-18T12:00', '2026-12-25 10:00'],
    ['pt', '2026-12-18T12:00', '2026-12-18'],
    ['czw', '2026-12-18T12:00', '2026-12-24'],
    ['przyszły piątek', '2026-12-18T08:00', '2026-12-25'],
    ['w następną sobotę', '2026-12-18T08:00', '2026-12-26'],
    ['w przyszłą środę', '2026-12-21T08:00', '2026-12-30'],
    ['next Monday', '2026-12-20T12:00', '2026-12-21'],
    ['next Sunday', '2026-12-20T12:00', '2026-12-27'],
  ])('quiz %s typed at %s', (text, now, expected) => {
    expect(summary(parse(`quiz ${text}`, at(now)))).toBe(expected);
  });

  it('does not take the word `nie` for a Sunday', () => {
    expect(parse('quiz nie zapomnieć pt')).toMatchObject({ draft: { note: 'nie zapomnieć' } });
  });
});

describe('dates', () => {
  it.each([
    ['dziś', '2026-12-20'],
    ['dzisiaj', '2026-12-20'],
    ['today', '2026-12-20'],
    ['jutro', '2026-12-21'],
    ['tomorrow', '2026-12-21'],
    ['pojutrze', '2026-12-22'],
    ['day after tomorrow', '2026-12-22'],
    ['za dzień', '2026-12-21'],
    ['za 3 dni', '2026-12-23'],
    ['in 3 days', '2026-12-23'],
    ['za tydzień', '2026-12-27'],
    ['in a week', '2026-12-27'],
    ['za 2 tygodnie', '2027-01-03'],
    ['in 2 weeks', '2027-01-03'],
    ['za 2 tyg.', '2027-01-03'],
    ['25.12', '2026-12-25'],
    ['25.12.', '2026-12-25'],
    ['25/12', '2026-12-25'],
    ['25.12.2026', '2026-12-25'],
    ['25/12/2026', '2026-12-25'],
    ['25.12.26', '2026-12-25'],
    ['2026-12-25', '2026-12-25'],
    ['25 grudnia', '2026-12-25'],
    ['25 gru', '2026-12-25'],
    ['25 grudnia 2026', '2026-12-25'],
    ['25 Dec', '2026-12-25'],
    ['Dec 25', '2026-12-25'],
    ['December 25th, 2026', '2026-12-25'],
    ['25th of December', '2026-12-25'],
    ['20.12', '2026-12-20'],
    ['19.12', '2027-12-19'],
    ['3 października', '2027-10-03'],
    ['29.02', '2028-02-29'],
    ['29 lutego', '2028-02-29'],
    ['pt 25.12', '2026-12-25'],
    ['jutro 21.12', '2026-12-21'],
  ])('quiz %s is on %s', (text, expected) => {
    expect(summary(parse(`quiz ${text}`))).toBe(expected);
  });

  it.each([
    ['stycznia', 'January', 'Jan', '2027-01-21'],
    ['lutego', 'February', 'Feb', '2027-02-21'],
    ['marca', 'March', 'Mar', '2027-03-21'],
    ['kwietnia', 'April', 'Apr', '2027-04-21'],
    ['maja', 'May', 'maj', '2027-05-21'],
    ['czerwca', 'June', 'cze', '2027-06-21'],
    ['lipca', 'July', 'lip', '2027-07-21'],
    ['sierpnia', 'August', 'sie', '2027-08-21'],
    ['września', 'September', 'wrz', '2027-09-21'],
    ['października', 'October', 'paź', '2027-10-21'],
    ['listopada', 'November', 'lis', '2027-11-21'],
    ['grudnia', 'December', 'Dec', '2026-12-21'],
  ])('knows %s, %s and %s', (polish, english, short, expected) => {
    for (const month of [polish, english, short]) {
      expect(summary(parse(`quiz 21 ${month}`))).toBe(expected);
    }
  });

  it('does not read `się 5` as the fifth of August', () => {
    expect(parse('uczyć się 5 godzin pt')).toMatchObject({
      draft: { note: 'uczyć się 5 godzin', date: '2026-12-25' },
    });
  });
});

describe('times', () => {
  it.each([
    ['10:00', '10:00'],
    ['9:30', '09:30'],
    ['14.30', '14:30'],
    ['10.30', '10:30'],
    ['o 10', '10:00'],
    ['o 10.05', '10:05'],
    ['at 10', '10:00'],
    ['@ 10', '10:00'],
    ['@10', '10:00'],
    ['godz. 10', '10:00'],
    ['o godz. 10.15', '10:15'],
    ['10am', '10:00'],
    ['2 pm', '14:00'],
    ['2:30pm', '14:30'],
    ['12am', '00:00'],
    ['12 pm', '12:00'],
    ['23:59', '23:59'],
  ])('quiz pt %s is at %s', (text, time) => {
    expect(parse(`quiz pt ${text}`)).toMatchObject({ draft: { time, note: '' } });
  });

  it.each([
    ['10:00-11:30', '10:00'],
    ['10:00–11:30', '10:00'],
    ['10:00 - 11:30', '10:00'],
    ['14.30-16.00', '14:30'],
    ['10-11:30', '10:00'],
    ['o 10-12', '10:00'],
    ['2-4pm', '14:00'],
    ['11-1pm', '11:00'],
    ['10-12pm', '10:00'],
    ['9am-5pm', '09:00'],
  ])('quiz pt %s starts at %s', (text, time) => {
    expect(parse(`quiz pt ${text}`)).toMatchObject({ draft: { time, note: '' } });
  });

  it.each([
    ['quiz 25.12 - 14:30', '2026-12-25 14:30'],
    ['quiz 14:30 - 25.12', '2026-12-25 14:30'],
    ['quiz 2 - 14:30 pt', '2026-12-25 14:30'],
    ['quiz 3-4 pt', '2026-12-25'],
  ])('%s has no range of hours', (text, expected) => {
    expect(summary(parse(text))).toBe(expected);
  });

  it('reads a number with a month as a date and the rest as a time', () => {
    expect(summary(parse('quiz 10.12 10.30'))).toBe('2027-12-10 10:30');
  });
});

describe('weights', () => {
  it.each([
    ['30%', 30],
    ['30 %', 30],
    ['waga 30', 30],
    ['waga: 30%', 30],
    ['z wagą 30', 30],
    ['weight 30', 30],
    ['1%', 1],
    ['100%', 100],
  ])('exam pt %s', (text, weight) => {
    expect(parse(`exam pt ${text}`)).toMatchObject({ draft: { weight, note: '' } });
  });
});

describe('kinds', () => {
  it.each([
    ['exam', 60, 'egzamin egzaminu egz egz. exam final'],
    ['credit', 50, 'zaliczenie zaliczenia zaliczeniowe zal credit'],
    ['test', 40, 'kolokwium kolokwia kolos kol sprawdzian test midterm'],
    ['quiz', 10, 'wejściówka wejściówkę kartkówka kartkówki quiz'],
    ['project', 30, 'projekt projektu project'],
    ['deadline', 20, 'termin deadline'],
  ])('%s weighs %d: %s', (kind, weight, names) => {
    for (const name of names.split(' ')) {
      expect(parse(`${name} pt`), name).toMatchObject({ draft: { kind, weight, note: '' } });
    }
  });

  it.each([
    ['kolokwium zaliczeniowe pt', 'test', 'zaliczeniowe'],
    ['zaliczenie projektu pt', 'credit', 'projektu'],
    ['final exam pt', 'exam', ''],
    ['final project pt', 'project', ''],
    ['termin oddania projektu pt', 'project', 'oddania'],
    ['egzamin termin 2 pt', 'exam', 'termin 2'],
    ['termin, drugi termin pt', 'deadline', 'drugi termin'],
  ])('%s is a %s', (text, kind, note) => {
    expect(parse(text)).toMatchObject({ draft: { kind, note } });
  });
});

describe('subjects', () => {
  it.each([
    ['micro', 'mikro MIKRO micro mikroekonomia mikroekonomii mikroekonomię microeconomics'],
    ['stats', 'stat stats statystyka statystyki statystyce statystykę statistics'],
  ])('finds %s in %s', (subjectId, words) => {
    for (const word of words.split(' ')) {
      expect(parse(`${word} quiz pt`), word).toMatchObject({ draft: { subjectId, note: '' } });
    }
  });

  it.each(['stan', 'status', 'static', 'mikrofon', 'mikrob', 'st', 'ekonomia'])(
    'leaves %s in the note',
    (word) => {
      expect(parse(`${word} quiz pt`)).toMatchObject({ draft: { subjectId: null, note: word } });
    },
  );

  const analysis = subject('analysis', 'Analiza matematyczna', 'Calculus');
  const data = subject('data', 'Analiza danych', 'Data analysis');
  const theory = subject('theory', 'Teoria gier', 'Theory of games');

  it.each([
    ['analiza pt', null, 'analiza'],
    ['analiza danych pt', 'data', ''],
    ['analiza matematyczna pt', 'analysis', ''],
    ['mikro statystyka pt', 'stats', 'mikro'],
    ['mikro stat pt', null, 'mikro stat'],
    ['esej by the 25th of December', null, 'esej'],
  ])('%s', (text, subjectId, note) => {
    expect(parse(text, SUNDAY_NOON, [micro, stats, analysis, data, theory])).toMatchObject({
      draft: { subjectId, note },
    });
  });
});

describe('the note', () => {
  it.each([
    ['Łączność bezprzewodowa egzamin pt', 'Łączność bezprzewodowa'],
    ['esej o Szekspirze na pt', 'esej o Szekspirze'],
    ['oddać do dziekanatu do dnia 25.12', 'oddać do dziekanatu'],
    ['wstęp do prawa, egzamin w pt', 'wstęp do prawa'],
    ['prawo - egzamin - pt 10:00', 'prawo'],
    ['rozdział 3 i 4 pt', 'rozdział 3 i 4'],
  ])('%s', (text, note) => {
    expect(parse(text)).toMatchObject({ draft: { note } });
  });
});

describe('problems', () => {
  it.each([
    ['', 'no-name'],
    ['   ', 'no-name'],
    ['pt 10:00', 'no-name'],
    ['- pt 10:00', 'no-name'],
    ['mikro kolokwium', 'no-date'],
    ['mikro kolokwium 10:00', 'no-date'],
    ['quiz 30.02', 'bad-date'],
    ['quiz 31.04', 'bad-date'],
    ['quiz 45 grudnia', 'bad-date'],
    ['quiz 32.13', 'bad-date'],
    ['quiz 25/13', 'bad-date'],
    ['quiz 29.02.2027', 'bad-date'],
    ['quiz 2027-13-01', 'bad-date'],
    ['quiz za 1000000000000 dni', 'bad-date'],
    ['quiz pt 25:00', 'bad-time'],
    ['quiz pt 10:60', 'bad-time'],
    ['quiz pt 10:5', 'bad-time'],
    ['quiz pt o 24', 'bad-time'],
    ['quiz pt o 25.12', 'bad-time'],
    ['quiz pt 13pm', 'bad-time'],
    ['quiz pt 0am', 'bad-time'],
    ['quiz pt 10:00 12:00', 'bad-time'],
    ['quiz pt 10:00-25:00', 'bad-time'],
    ['quiz pt 0%', 'bad-weight'],
    ['quiz pt 101%', 'bad-weight'],
    ['quiz pt 12,5%', 'bad-weight'],
    ['quiz pt 12.5 %', 'bad-weight'],
    ['quiz pt -5%', 'bad-weight'],
    ['quiz pt waga 300', 'bad-weight'],
    ['quiz pt 20% 30%', 'bad-weight'],
    ['quiz pt sob', 'several-dates'],
    ['quiz 25.12 26.12', 'several-dates'],
    ['quiz jutro 25.12', 'several-dates'],
    ['quiz czw 25.12.2026', 'weekday-mismatch'],
    ['quiz jutro pt', 'weekday-mismatch'],
    ['quiz 25.12.2025', 'past'],
    ['quiz 2026-12-19', 'past'],
    ['quiz dziś 11:59', 'past'],
    ['quiz 20.12 10:00', 'past'],
  ])('%j: %s', (text, problem) => {
    expect(parse(text)).toEqual({ ok: false, problem });
  });

  it('reports the first one in a fixed order', () => {
    const lines: readonly (readonly [string, string])[] = [
      ['30.02 25:00 0% 25.12 26.12', 'bad-date'],
      ['25:00 0% 25.12 26.12', 'bad-time'],
      ['0% 25.12 26.12', 'bad-weight'],
      ['czw 25.12 26.12', 'several-dates'],
      ['czw 25.12', 'weekday-mismatch'],
      ['10:00', 'no-name'],
      ['quiz 10:00', 'no-date'],
      ['quiz dziś 10:00', 'past'],
    ];
    expect(lines.map(([text]) => summary(parse(text)))).toEqual(lines.map(([, first]) => first));
  });

  it('accepts a time today that is not over', () => {
    expect(summary(parse('quiz dziś 12:00'))).toBe('2026-12-20 12:00');
  });
});

it('gives a real future date with a weight in range, or a problem, for any text', () => {
  const pieces = (
    'mikro statystyki egzamin egz. kolokwium zal quiz projekt termin final pt śr. sobotę nd Fri next ' +
    'przyszły dziś jutro za in a 3 dni tygodnie week 25.12 29.02 30.13 25/12/2026 2026-12-25 0000-00-00 ' +
    '99.99.9999 25 gru Dec 31 lutego of th 10:00 14.30 25:61 o at godz. @ 10 am 2pm 30% % waga 999 -5% ' +
    '9999999999999999999999 w z na . , - : / \\ ( ) [ * + ? ^ $ | ½ ² ´ İ ß ﬁ \u0301 \u0000 \ud800 ' +
    '٣ 🎓 ключ __proto__ constructor'
  ).split(' ');
  const gaps = [' ', ' ', ' ', ' ', '', '\u00a0', '\n', '\t '];
  const random = seededRandom(20_261_220);
  const pick = (from: readonly string[]) => from[Math.floor(random() * from.length)] ?? '';
  let accepted = 0;
  for (let round = 0; round < 20_000; round += 1) {
    const length = Math.floor(random() * 9);
    const text = Array.from({ length }, () => pick(pieces) + pick(gaps)).join('');
    const result = parse(text);
    if (!result.ok) continue;
    accepted += 1;
    const { date, time, weight } = result.draft;
    const isReal =
      parseCivilDate(date) === date &&
      (time === null || parseClockTime(time) === time) &&
      `${date} ${time ?? '24:00'}` >= '2026-12-20 12:00' &&
      Number.isInteger(weight) &&
      weight >= 1 &&
      weight <= 100;
    if (!isReal) throw new Error(`${JSON.stringify(text)} gave ${JSON.stringify(result)}`);
  }
  expect(accepted).toBeGreaterThan(1000);
});
