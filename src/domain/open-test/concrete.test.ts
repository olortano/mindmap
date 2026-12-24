import { describe, expect, it } from 'vitest';
import { addsNumber, isConcrete } from './concrete';
import type { Passage } from './passages';

const leave: Record<'pl' | 'en', Passage> = {
  pl: {
    about: 'Urlop wypoczynkowy',
    kind: 'topic',
    text: 'Pracownik ma 20 dni urlopu, a po 10 latach pracy 26 dni. Urlop na żądanie to najwyżej 4 dni w roku. Pracodawca może odwołać pracownika z urlopu tylko wtedy, gdy jego obecność w firmie jest konieczna. Ekwiwalent wypłaca się przy rozwiązaniu umowy.',
    terms: ['urlop na żądanie', 'wymiar urlopu'],
    question: null,
  },
  en: {
    about: 'Annual leave',
    kind: 'topic',
    text: 'An employee has 20 days of leave, and 26 days after 10 years of work. Leave on demand is at most 4 days a year. The employer may call an employee back only when the company cannot do without them. Unused leave is paid out at the end of the contract.',
    terms: ['leave on demand'],
    question: null,
  },
};

describe('a question that only names the topic or a term', () => {
  it.each([
    'Wyjaśnij własnymi słowami temat „Urlop wypoczynkowy”. Co jest w nim najważniejsze?',
    'Omów urlop wypoczynkowy.',
    'Co wiesz o urlopie wypoczynkowym?',
    'Jakie jest znaczenie urlopu wypoczynkowego?',
    'Przedstaw główne zagadnienia tematu „Urlop wypoczynkowy”.',
    'Co oznacza pojęcie „urlop na żądanie”? Wyjaśnij własnymi słowami.',
    'Zdefiniuj wymiar urlopu.',
    'Czym jest ekwiwalent?',
    'Kim jest pracodawca?',
  ])('is refused in Polish: %s', (question) => {
    expect(isConcrete(question, leave.pl, 'pl')).toBe(false);
  });

  it.each([
    'Explain the topic “Annual leave” in your own words. What matters most in it?',
    'Why is annual leave important?',
    'Discuss the main ideas of annual leave.',
    'What does the term “leave on demand” mean? Explain it in your own words.',
    'What is an employer?',
    'Define the contract.',
  ])('is refused in English: %s', (question) => {
    expect(isConcrete(question, leave.en, 'en')).toBe(false);
  });
});

describe('a question about one thing in the material', () => {
  it.each([
    'Po ilu latach pracy pracownik ma 26 dni urlopu?',
    'Jaki jest limit urlopu na żądanie?',
    'Kiedy pracodawca może odwołać pracownika z urlopu?',
    'Czym różni się urlop na żądanie od zwykłego urlopu?',
    'Co oznacza dla pracownika rozwiązanie umowy?',
    'Jakie są 3 warunki odwołania pracownika?',
  ])('passes in Polish: %s', (question) => {
    expect(isConcrete(question, leave.pl, 'pl')).toBe(true);
  });

  it.each([
    'After how many years of work does an employee get 26 days of leave?',
    'What is the limit of leave on demand?',
    'When may an employer call an employee back?',
    'What does the end of the contract mean for unused leave?',
  ])('passes in English: %s', (question) => {
    expect(isConcrete(question, leave.en, 'en')).toBe(true);
  });
});

describe('a title that says something itself', () => {
  const rule: Passage = {
    about: 'Kierowca nie płaci kary, gdy zatrzymał się z powodu awarii albo wezwania policji.',
    kind: 'topic',
    text: 'Podstawa i przepisy',
    terms: [],
    question: null,
  };

  it('can be asked about, when the question leaves its answer out', () => {
    expect(isConcrete('Kiedy kierowca nie płaci kary?', rule, 'pl')).toBe(true);
    const short = { ...rule, about: 'OSZCZĘDZAJ CZAS, ALE NIE REZYGNUJ ZE SNU.' };
    expect(isConcrete('Z czego nie rezygnować, gdy oszczędza się czas?', short, 'pl')).toBe(true);
  });

  it('is no question when it is repeated whole', () => {
    const whole = `Wyjaśnij własnymi słowami temat „${rule.about}”.`;
    expect(isConcrete(whole, rule, 'pl')).toBe(false);
  });

  it('is not a heading, however long', () => {
    const about = 'Od czego zacząć remont: kolejne prace i koszty dla każdego etapu';
    const heading = { ...rule, about };
    expect(isConcrete('Omów prace i koszty każdego etapu.', heading, 'pl')).toBe(false);
  });
});

it('refuses what the material does not hold', () => {
  expect(isConcrete('Jak nazywa się stolica Francji?', leave.pl, 'pl')).toBe(false);
  expect(isConcrete('Dlaczego pracownik ma 35 dni urlopu?', leave.pl, 'pl')).toBe(false);
});

it('takes the question of a flashcard for material', () => {
  const card = { ...leave.pl, text: 'Najwyżej 4 dni.', question: 'Ile dni trwa wyjazd służbowy?' };
  expect(isConcrete('Ile dni trwa wyjazd służbowy?', card, 'pl')).toBe(true);
  const untitled = { ...card, about: 'Ile dni trwa wyjazd służbowy?' };
  expect(isConcrete('Ile dni trwa wyjazd służbowy?', untitled, 'pl')).toBe(true);
});

it('knows a number in any spelling, and lets a small one count', () => {
  expect(addsNumber('limit 2 500 000 zł', 'Limit to 2.500.000 zł.')).toBe(false);
  expect(addsNumber('3 warunki', 'Warunki: staż, wiek i umowa.')).toBe(false);
  expect(addsNumber('limit 40%', 'Limit to 30%.')).toBe(true);
});
