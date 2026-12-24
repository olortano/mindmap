import { describe, expect, it } from 'vitest';
import { sampleAnswer, sampleOpenTest } from '../../testing/sample-open-tests';
import type { Locale } from '../tutor/words';
import { isConcrete } from './concrete';
import { deviceQuestions } from './device-questions';
import type { OpenTest } from './open-test';
import { leastAsked, type Passage } from './passages';

const passage = (change: Partial<Passage> = {}): Passage => ({
  about: 'Popyt',
  kind: 'topic',
  text: 'Popyt maleje, gdy cena rośnie.',
  terms: ['cena', 'dochód'],
  question: null,
  ...change,
});
const texts = (passages: readonly Passage[], locale: Locale = 'pl', earlier?: readonly string[]) =>
  deviceQuestions(passages, locale, earlier).map(({ text }) => text);
const only = (change: Partial<Passage>, locale: Locale = 'pl') =>
  deviceQuestions([passage(change)], locale)[0];

describe('a question from the device', () => {
  const part = 'W części „Basen” materiał';
  it.each([
    [
      'Dzieci pływają bez opłat, jeśli przyjdą z klasą.',
      `${part} mówi: „Dzieci pływają bez opłat”. Kiedy albo pod jakim warunkiem?`,
    ],
    [
      'Aby wejść na głęboki tor, pływak zdaje krótki test.',
      `${part} podaje cel: „Aby wejść na głęboki tor”. Co jest do tego potrzebne?`,
    ],
    [
      'Gdy woda ma mniej niż 24 stopnie, tor jest zamknięty.',
      `${part} opisuje sytuację: „Gdy woda ma mniej niż 24 stopnie”. Co wtedy?`,
    ],
    [
      'Ratownik pracuje codziennie z wyjątkiem świąt państwowych.',
      `${part} mówi: „Ratownik pracuje codziennie”. Jaki wyjątek podaje?`,
    ],
    [
      'Karnet kosztuje 85 zł i działa miesiąc.',
      `${part} mówi: „Karnet kosztuje ___ zł i działa miesiąc.”. Jakiej liczby lub daty brakuje?`,
    ],
    [
      'Szafki są zamykane, ponieważ rzeczy ginęły.',
      `${part} mówi: „Szafki są zamykane”. Jaki powód podaje?`,
    ],
    [
      'Trener nagrywa każdy trening, żeby poprawić styl.',
      `${part} mówi: „Trener nagrywa każdy trening”. W jakim celu?`,
    ],
    [
      'Tor ósmy: tylko szybkie pływanie.',
      'Co materiał podaje w części „Basen” pod hasłem „Tor ósmy”?',
    ],
    [
      'Basen:\n- czepek\n- klapki\n- ręcznik',
      `${part} podaje listę, która zaczyna się od „czepek”. Wymień pozostałe punkty (2).`,
    ],
  ])('asks about one thing that this says: %s', (text, question) => {
    expect(only({ about: 'Basen', text })).toMatchObject({ about: 'Basen', text: question });
    expect(text).toContain(only({ about: 'Basen', text })?.reference);
  });

  it.each([
    [
      'Children swim free if they come with their class.',
      'In the part “Pool” the material says: “Children swim free”. When, or on what condition?',
    ],
    [
      'A pass costs 85 zł and lasts a month.',
      'In the part “Pool” the material says: “A pass costs ___ zł and lasts a month.”. Which number or date is missing?',
    ],
    [
      'Lane eight: only fast swimming.',
      'What does the material say in the part “Pool” under “Lane eight”?',
    ],
  ])('asks in English about: %s', (text, question) => {
    expect(only({ about: 'Pool', text }, 'en')?.text).toBe(question);
  });

  it('asks what the entry for a term says, not what the term means', () => {
    const term = { about: 'podaż', kind: 'term', terms: [] } as const;
    const text = 'Ilość dobra, którą firmy chcą sprzedać przy danej cenie.';
    const asked = only({ ...term, text })?.text ?? '';
    expect(asked).toBe(
      'Co materiał opisuje słowami: „Ilość dobra, którą firmy chcą sprzedać przy danej cenie.”? Podaj nazwę.',
    );
    expect(isConcrete(asked, passage({ ...term, text }), 'pl')).toBe(true);
    expect(
      only({ ...term, about: 'supply', text: 'It grows when the price rises.' }, 'en'),
    ).toBeUndefined();
    const grown = { ...term, about: 'supply', text: 'Supply grows when the price rises.' };
    expect(only(grown, 'en')?.text).toMatch(/^In the entry for the term “supply” the material/);
  });

  it('keeps the question of a flashcard, unless it only asks what a term is', () => {
    expect(only({ question: 'Co robi popyt, gdy cena rośnie?' })).toEqual({
      about: 'Popyt',
      text: 'Co robi popyt, gdy cena rośnie?',
      reference: 'Popyt maleje, gdy cena rośnie.',
      terms: ['cena', 'dochód'],
    });
    expect(only({ question: 'Czym jest popyt?' })?.text).toBe(
      'W części „Popyt” materiał mówi: „Popyt maleje”. Kiedy albo pod jakim warunkiem?',
    );
  });

  it('names only the terms that its answer uses', () => {
    expect(only({})?.terms).toEqual(['cena']);
  });

  it('leaves out a title that its quote starts with', () => {
    const text = 'Regulamin parkowania na osiedlu obowiązuje, gdy szlaban jest otwarty.';
    expect(only({ about: 'Regulamin parkowania na osiedlu…', text })?.text).toBe(
      'Materiał mówi: „Regulamin parkowania na osiedlu obowiązuje”. Kiedy albo pod jakim warunkiem?',
    );
  });
});

describe('a test from the device', () => {
  const numbered = (count: number) =>
    Array.from({ length: count }, (_, index) =>
      passage({ about: `Dział ${index}`, text: `Punkt ${index} działa, gdy pada deszcz.` }),
    );

  it('has one question about each passage, up to a hundred', () => {
    expect(texts([])).toEqual([]);
    expect(texts(numbered(3))).toHaveLength(3);
    const about = deviceQuestions(numbered(101), 'pl').map((question) => question.about);
    expect(about).toHaveLength(100);
    expect(about).not.toContain('Dział 100');
  });

  it('goes on past what says nothing to ask about', () => {
    const empty = passage({ about: 'Informacje', text: 'Zasady ruchu\n\nSkrót: zr' });
    const links = passage({ about: 'Linki', text: 'https://example.com/a' });
    const all = [...Array.from({ length: 60 }, () => links), empty, ...numbered(100)];
    const questions = deviceQuestions(all, 'pl', [], 'Zasady ruchu');
    expect(questions).toHaveLength(100);
    expect(questions[0]?.about).toBe('Dział 0');
  });

  it('takes no title of another part for an answer', () => {
    const text = 'Tor drugi: nauka działa w 2 grupach.';
    const heading = passage({ about: 'Nauka działa w 2 grupach', text: 'Nauka.' });
    const value = texts([passage({ about: 'Basen', text })]);
    expect(value[0]).toContain('pod hasłem „Tor drugi”');
    expect(texts([passage({ about: 'Basen', text }), heading]).join()).not.toContain('pod hasłem');
    const whole = passage({ about: 'Tor drugi: nauka działa w 2 grupach', text: 'Nauka.' });
    expect(texts([passage({ about: 'Basen', text }), whole])).toEqual([]);
  });

  it('asks for one missing number once, also in other words around it', () => {
    const pool = 'Dzieci do lat siedmiu pływają na basenie za 5 zł przez cały sezon letni.';
    const same = 'Dzieci do lat siedmiu od 2019 r. pływają na basenie za 5 zł przez sezon letni.';
    const other = same.replace('5 zł', '8 zł');
    const ask = (text: string) =>
      texts([passage({ about: 'Cennik', text: pool }), passage({ about: 'Regulamin', text })]);
    expect(ask(same).filter((text) => text.includes('za ___ zł'))).toHaveLength(1);
    expect(ask(other).filter((text) => text.includes('za ___ zł'))).toHaveLength(2);
  });

  it('does not ask the same twice', () => {
    const text = 'Popyt maleje, gdy cena rośnie. Popyt rośnie, jeśli dochód rośnie.';
    expect(texts([passage({ text }), passage({ text }), passage({ text })])).toEqual([
      expect.stringContaining('„Popyt maleje”'),
      expect.stringContaining('„Popyt rośnie”'),
    ]);
  });

  it('asks about something else than an earlier test, while there is something else', () => {
    const text = 'Popyt maleje, gdy cena rośnie. Popyt rośnie, jeśli dochód rośnie.';
    const first = texts([passage({ text })]);
    const second = texts([passage({ text })], 'pl', first);
    expect(second).not.toEqual(first);
    expect(texts([passage({ text })], 'pl', [...first, ...second])).toEqual(first);
  });

  it('reaches every passage in a row of short tests', () => {
    const [first] = numbered(1);
    if (first === undefined) throw new Error('expected a passage');
    const more = ['Kupujący czeka, gdy cena spada.', 'Sprzedawca zyskuje, gdy cena rośnie.'];
    const all = [...numbered(5), ...more.map((text) => ({ ...first, text }))];
    const tests: OpenTest[] = [];
    for (let round = 0; round < 4; round += 1) {
      const questions = deviceQuestions(leastAsked(all, tests).slice(0, 2), 'pl');
      tests.unshift(
        sampleOpenTest(1, { answers: questions.map((question) => sampleAnswer({ question })) }),
      );
    }
    const asked = tests.flatMap(({ answers }) =>
      answers.map(({ question }) => `${question.about}: ${question.reference}`),
    );
    expect(new Set(asked)).toEqual(new Set(all.map(({ about, text }) => `${about}: ${text}`)));
  });

  it('cuts a long reference after a sentence, or after a word with a mark', () => {
    const question = 'Co robi popyt, gdy cena rośnie?';
    const long = 'Popyt maleje, gdy cena rośnie. '.repeat(60);
    const cut = only({ question, text: long })?.reference ?? '';
    expect(cut.length).toBeGreaterThan(1100);
    expect(cut.length).toBeLessThanOrEqual(1200);
    expect(cut.endsWith('rośnie.')).toBe(true);
    const words = `Popyt i cena ${'słowo '.repeat(400)}`;
    expect(only({ question, text: words })?.reference).toMatch(/ słowo…$/);
  });
});

it('never asks for the end of a sentence without saying what it asks about', () => {
  const asked = (text: string, locale: 'pl' | 'en') =>
    deviceQuestions([passage({ about: 'Klub', text, terms: [] })], locale)[0]?.text;
  expect(asked('Zniżka klubowa obejmuje wejścia poranne dla studentów dziennych.', 'pl')).toBe(
    'W części „Klub” materiał mówi: „Zniżka klubowa obejmuje …”. Co obejmuje?',
  );
  expect(asked('The club discount covers morning visits for students and teachers.', 'en')).toBe(
    'In the part “Klub” the material says: “The club discount covers …”. Covers what?',
  );
});

it('asks about one long sentence once, also under two titles', () => {
  const text = 'Karnet całoroczny kosztuje dla mieszkańca miasta 340 zł i obejmuje basen.';
  const under = (about: string) => passage({ about, text, terms: [] });
  const asked = deviceQuestions([under('Karnety'), under('Podsumowanie')], 'pl');
  const quotes = asked.map((question) => /„([^„”]*)”\./.exec(question.text)?.[1]);
  expect(new Set(quotes).size).toBe(quotes.length);
});
