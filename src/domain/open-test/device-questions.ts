import { shorten } from '../course/sections';
import { fold } from '../knowledge/fold';
import { isSameWord, type Locale, type Word, wordsOf } from '../tutor/words';
import { isConcrete } from './concrete';
import { type Ask, type Fact, factsOf, quotable } from './facts';
import { MAX_QUESTIONS, type OpenQuestion } from './open-test';
import type { Passage } from './passages';
import { referenceOf } from './reference';
import { isSameAnswer, type Stems, stemsOf, stemsWithNumber } from './same-answer';
import { usedTerms } from './used-terms';

/** `place` is "w części „Popyt”", or empty when the quote says it already. */
type Wording = (place: string, quote: string, fact: Fact) => string;

const saysPl = (place: string) => (place === '' ? 'Materiał' : `W${place.slice(1)}materiał`);
const saysEn = (place: string) =>
  place === '' ? 'The material' : `I${place.slice(1)}the material`;

const points = (count: number | undefined) => (count === undefined ? '' : ` (${count})`);

const WORDINGS: Readonly<Record<Locale, Readonly<Record<Ask, Wording>>>> = {
  pl: {
    condition: (place, quote) =>
      `${saysPl(place)} mówi: „${quote}”. Kiedy albo pod jakim warunkiem?`,
    requirement: (place, quote) =>
      `${saysPl(place)} podaje cel: „${quote}”. Co jest do tego potrzebne?`,
    outcome: (place, quote) => `${saysPl(place)} opisuje sytuację: „${quote}”. Co wtedy?`,
    exception: (place, quote) => `${saysPl(place)} mówi: „${quote}”. Jaki wyjątek podaje?`,
    number: (place, quote) => `${saysPl(place)} mówi: „${quote}”. Jakiej liczby lub daty brakuje?`,
    reason: (place, quote) => `${saysPl(place)} mówi: „${quote}”. Jaki powód podaje?`,
    purpose: (place, quote) => `${saysPl(place)} mówi: „${quote}”. W jakim celu?`,
    value: (place, quote) => {
      const [row, column] = quote.split(' · ');
      return column === undefined
        ? `Co materiał podaje ${place}pod hasłem „${quote}”?`
        : `Co materiał podaje ${place}w wierszu „${row}” i kolumnie „${column}”?`;
    },
    name: (place, quote) => `Co materiał opisuje ${place}słowami: „${quote}”? Podaj nazwę.`,
    items: (place, quote, { count }) =>
      `${saysPl(place)} podaje listę: „${quote}: …”. Wymień jej punkty${points(count)}.`,
    list: (place, quote, { count }) =>
      `${saysPl(place)} podaje listę, która zaczyna się od „${quote}”. Wymień pozostałe punkty${points(count)}.`,
    series: (place, quote) => `${saysPl(place)} wylicza: „${quote}, …”. Co jeszcze wymienia?`,
    comparison: (place, quote) => `${saysPl(place)} mówi: „${quote} …”. Z czym to porównuje?`,
    object: (place, quote, { asked }) => `${saysPl(place)} mówi: „${quote} …”. ${asked}?`,
  },
  en: {
    condition: (place, quote) => `${saysEn(place)} says: “${quote}”. When, or on what condition?`,
    requirement: (place, quote) => `${saysEn(place)} gives a goal: “${quote}”. What does it take?`,
    outcome: (place, quote) => `${saysEn(place)} describes a case: “${quote}”. What happens then?`,
    exception: (place, quote) => `${saysEn(place)} says: “${quote}”. What exception does it give?`,
    number: (place, quote) => `${saysEn(place)} says: “${quote}”. Which number or date is missing?`,
    reason: (place, quote) => `${saysEn(place)} says: “${quote}”. What reason does it give?`,
    purpose: (place, quote) => `${saysEn(place)} says: “${quote}”. For what purpose?`,
    value: (place, quote) => {
      const [row, column] = quote.split(' · ');
      return column === undefined
        ? `What does the material say ${place}under “${quote}”?`
        : `What does the material say ${place}in the row “${row}” and the column “${column}”?`;
    },
    name: (place, quote) => `What does the material describe ${place}as “${quote}”? Give its name.`,
    items: (place, quote, { count }) =>
      `${saysEn(place)} gives a list: “${quote}: …”. Name its points${points(count)}.`,
    list: (place, quote, { count }) =>
      `${saysEn(place)} gives a list that starts with “${quote}”. Name the other points${points(count)}.`,
    series: (place, quote) => `${saysEn(place)} lists: “${quote}, …”. What else does it list?`,
    comparison: (place, quote) =>
      `${saysEn(place)} says: “${quote} …”. What does it compare this with?`,
    object: (place, quote, { asked }) => `${saysEn(place)} says: “${quote} …”. ${asked}?`,
  },
};

type Place = (about: string, above?: string) => string;
const PLACES: Readonly<Record<Locale, Readonly<Record<Passage['kind'], Place>>>> = {
  pl: {
    topic: (about, above) => `w części „${about}”${above ? ` (dział „${above}”)` : ''} `,
    term: (about) => `w opisie pojęcia „${about}” `,
  },
  en: {
    topic: (about, above) => `in the part “${about}”${above ? ` (under “${above}”)` : ''} `,
    term: (about) => `in the entry for the term “${about}” `,
  },
};
/** "Dane" or "Etapy procesu" does not say of what. */
const MAX_SHORT_TITLE = 3;
const isShort = (title: string) => title.split(/\s+/).length <= MAX_SHORT_TITLE;
/** The name of a file, a date, or the place of the files in the course is no title. */
const NO_TITLE = /[_·<>]|\.\p{L}{2,4}(?!\p{L})|\d{2}|^\P{L}|^(?:mapa myśli|mind map|slajd|slide)/iu;
/** The labels of a diagram run into one, or a title in another alphabet. */
const isMessy = (title: string) =>
  /[åæøß]|\*$|^\d+$|^\d+ \p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+$/iu.test(title) ||
  (!/\p{Ll}/u.test(title) && title.split(/\s+/).length > 5);
const MAX_TITLE = 80;
const SAME_START = 25;
/** A quote of this length asks the same under every title. "ok. ___ zł" does not. */
const LONG_QUOTE = 40;
const LONG_NUMBER = 10;
const startOf = (text: string) => fold(text).slice(0, SAME_START);

/**
 * One question about each passage that says something to ask about. `earlier` are the questions of
 * finished tests, which come again only when a passage has no other. `subject` is its name, which
 * answers nothing.
 */
export function deviceQuestions(
  passages: readonly Passage[],
  locale: Locale,
  earlier: readonly string[] = [],
  subject = '',
): readonly OpenQuestion[] {
  const askedBefore = new Set(earlier.map(fold));
  const inThisTest = new Set<string>();
  const answered: Stems[] = [];
  const titles = new Set(passages.flatMap(({ about }) => about.split(' · ').map(bareOf)));
  const questions: OpenQuestion[] = [];
  for (const passage of passages) {
    if (questions.length === MAX_QUESTIONS) break;
    const left = candidates(passage, locale, subject, titles).filter(
      ({ keys, stems }) =>
        keys.every((key) => !inThisTest.has(key)) &&
        !answered.some((other) => isSameAnswer(stems, other)),
    );
    const chosen = left.find(({ question }) => !askedBefore.has(fold(question.text))) ?? left[0];
    if (chosen === undefined) continue;
    for (const key of chosen.keys) inThisTest.add(key);
    answered.push(chosen.stems);
    questions.push(chosen.question);
  }
  return questions;
}

interface Candidate {
  readonly question: OpenQuestion;
  /** What its answer says. */
  readonly stems: Stems;
  /** Two questions with one of them in common ask the same. */
  readonly keys: readonly string[];
}

const bareOf = (text: string) =>
  fold(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** `titles` are those of all passages. The answer to a question is never only one of them. */
function candidates(
  passage: Passage,
  locale: Locale,
  subject: string,
  titles: ReadonlySet<string>,
): readonly Candidate[] {
  const { about, text, terms, question } = passage;
  if (question !== null && isConcrete(question, passage, locale)) {
    const own = { about, text: question, reference: referenceOf(text), terms };
    return [{ question: own, stems: stemsOf(own.reference), keys: [fold(question)] }];
  }
  const facts = factsOf(passage, locale, subject).filter(
    ({ ask, quote, reference, name }) =>
      // "AI ACT" and "Customer 6.0" are names only for who sees the part they are in.
      !(
        name !== undefined &&
        reference.startsWith(`${name}: `) &&
        (/\d|^\P{Ll}{1,7}$/u.test(name) || quote.split(/\s+/).length < 7) &&
        passage.kind === 'topic' &&
        placeOfName(name, placesFor(passage), locale) === undefined
      ) &&
      // "Definicja IoT" sends whoever looks for another name the wrong way.
      !(
        name !== undefined &&
        /^\W*(?:definicja|definition)/iu.test(passage.about) &&
        !wordsOf(name, locale).some((word) => isIn(word, passage.about, locale))
      ) &&
      // A row of a table that lost its lines.
      !/^[^|]{2,60}: \|/.test(reference) &&
      !titles.has(bareOf(reference)) &&
      (ask !== 'value' || !titles.has(bareOf(reference).slice(bareOf(quote).length).trim())),
  );
  return facts.map((fact) => {
    const reference = referenceOf(fact.reference);
    const used = usedTerms(terms, reference, locale).filter(({ isUsed }) => isUsed);
    const asked = questionAbout(fact, passage, locale);
    const squeezed = bareOf(reference).replaceAll(' ', '');
    return {
      question: { about, text: asked, reference, terms: used.map(({ term }) => term) },
      stems:
        fact.missing === undefined ? stemsOf(reference) : stemsWithNumber(fact.quote, fact.missing),
      keys: [
        fold(asked),
        JSON.stringify([fact.ask, fact.quote, squeezed]),
        ...(fact.quote.length >= LONG_QUOTE || fact.ask === 'name' ? [bareOf(fact.quote)] : []),
        // Two sentences with the same date tell of the same event.
        ...((fact.missing ?? '').length >= LONG_NUMBER ? [`date ${fold(fact.missing ?? '')}`] : []),
      ],
    };
  });
}

/** The title and the one above it, each empty when it says nothing. */
function placesFor({ about, within = '' }: Pick<Passage, 'about' | 'within'>): readonly string[] {
  // "Kryteria oceny (z obrazków w pliku)"
  const [title = '', above = ''] = [about, within].map((one) =>
    one.replace(/\s*\([^()]*(?:plik|slajd|obraz|file|slide)[^()]*\)/giu, ''),
  );
  return [
    isMessy(title) ? '' : shorten(quotable(title), MAX_TITLE),
    isMessy(above) || NO_TITLE.test(above) || above.length > MAX_TITLE ? '' : quotable(above),
  ];
}

function questionAbout(fact: Fact, { about, kind, within = '' }: Passage, locale: Locale): string {
  const { ask, quote, name } = fact;
  const [title = '', above = ''] = placesFor({ about, within });
  const places = PLACES[locale];
  const word = WORDINGS[locale][ask];
  if (name !== undefined) {
    const shown = placeOfName(name, [title, above], locale);
    return word(shown === undefined ? '' : places.topic(shown), quote, fact);
  }
  // The start of a slide without a title is its title.
  const isRepeated =
    title === '' ||
    quote === title ||
    (title.length >= SAME_START && startOf(quote) === startOf(title));
  if (isRepeated) return word(above === '' ? '' : places.topic(above), quote, fact);
  return word(places[kind](title, isShort(title) ? above : ''), quote, fact);
}

/** The part to look in, when it does not give the name away: "Solutionism" for "Solucjonizm". */
function placeOfName(name: string, places: readonly string[], locale: Locale): string | undefined {
  const startsOf = (text: string) =>
    new Set(fold(text).match(/(?<!\p{L})\p{L}{4}(?=\p{L})/gu) ?? []);
  const starts = startsOf(name);
  return places.find(
    (place) =>
      place !== '' &&
      !wordsOf(place, locale).some((one) => isIn(one, name, locale)) &&
      ![...startsOf(place)].some((start) => starts.has(start)),
  );
}

const isIn = (word: Word, text: string, locale: Locale) =>
  wordsOf(text, locale).some((other) => isSameWord(word, other, locale));
