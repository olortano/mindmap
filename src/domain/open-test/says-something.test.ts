import { expect, it } from 'vitest';
import type { Passage } from './passages';
import { isAboutItself, saysSomething } from './says-something';

const passage = (text: string, about = 'Wypożyczalnia rowerów'): Passage => ({
  about,
  kind: 'topic',
  text,
  terms: [],
  question: null,
});

it.each([
  ['a sentence', 'Stary łańcuch głośno skrzypi podczas jazdy.'],
  ['a list of single words', '1. Forming\n2. Storming\n3. Norming\n4. Performing'],
  ['words that only a page broke apart', 'Hamulec tarczowy\n\nzatrzymuje koło'],
])('hears something in %s', (_, text) => {
  expect(saysSomething(passage(text))).toBe(true);
});

it.each([
  ['a list of links', 'Zobacz też:\nhttps://example.com/a\nwww.example.com/dwa/trzy/cztery'],
  ['the lead of a list that is gone', 'W wypożyczalni klubu można pożyczyć następujące rzeczy:'],
  ['a few words', 'Rower i kask'],
])('hears nothing in %s', (_, text) => {
  expect(saysSomething(passage(text))).toBe(false);
});

it.each(['Plan zajęć', 'Wypożyczalnia · Literatura', 'Course outline'])(
  'hears nothing in a part titled %s, whatever it holds',
  (about) => {
    expect(saysSomething(passage('Pierwsze spotkanie klubu odbywa się w parku.', about))).toBe(
      false,
    );
  },
);

it.each([
  ['Zakres materiału', true],
  ['Cel szkolenia i podstawa prawna', true],
  ['Purpose of the course', true],
  ['Cel wypożyczalni', false],
  ['Zakres ruchu kierownicy', false],
])('tells a part about the course itself from the material: %s', (about, isItself) => {
  expect(isAboutItself(passage('Szkolenie pomaga jeździć bezpiecznie.', about))).toBe(isItself);
});
