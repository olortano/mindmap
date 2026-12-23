import { shorten } from '../course/sections';
import { fold } from '../knowledge/fold';
import type { Locale } from '../tutor/words';
import { isConcrete } from './concrete';
import { type Ask, type Fact, factsOf, quotable } from './facts';
import { MAX_QUESTIONS, type OpenQuestion } from './open-test';
import type { Passage } from './passages';
import { referenceOf } from './reference';
import { isSameAnswer, type Stems, stemsOf, stemsWithNumber } from './same-answer';
import { usedTerms } from './used-terms';

/** `place` is "w części „Popyt”", or empty when the quote says it already. */
type Wording = (place: string, quote: string) => string;

const saysPl = (place: string) => (place === '' ? 'Materiał' : `W${place.slice(1)}materiał`);
const saysEn = (place: string) =>
  place === '' ? 'The material' : `I${place.slice(1)}the material`;

/** What the last word before the gap asks for: "Rabat jest dla ___" becomes "Dla kogo albo czego?". */
const AFTER: Readonly<Record<Locale, Readonly<Record<string, string>>>> = {
  pl: {
    na: 'Na co albo na czym?',
    do: 'Do czego?',
    od: 'Od czego?',
    przez: 'Przez co albo przez kogo?',
    dla: 'Dla kogo albo czego?',
    po: 'Po czym?',
    przed: 'Przed czym?',
    między: 'Między czym a czym?',
    z: 'Z czego albo z czym?',
    ze: 'Z czego albo z czym?',
    w: 'W czym albo gdzie?',
    we: 'W czym albo gdzie?',
    za: 'Za co albo za czym?',
    pod: 'Pod czym?',
    nad: 'Nad czym?',
    o: 'O czym albo o ile?',
    i: 'Co jeszcze?',
    oraz: 'Co jeszcze?',
    lub: 'Jaka jest druga możliwość?',
    albo: 'Jaka jest druga możliwość?',
    ale: 'Jakie zastrzeżenie dodaje?',
    lecz: 'Jakie zastrzeżenie dodaje?',
  },
  en: {
    to: 'To what?',
    of: 'Of what?',
    for: 'For whom or what?',
    by: 'By what or by how much?',
    from: 'From what?',
    with: 'With what?',
    into: 'Into what?',
    on: 'On what?',
    in: 'In what, or where?',
    and: 'What else?',
    or: 'What is the other option?',
    but: 'What does it add as a limit?',
  },
};

/** "not only … but ___" adds something and limits nothing. */
const NOT_ONLY = /(?<!\p{L})(?:nie tylko|not only)(?!\p{L})/iu;

function askForEnd(quote: string, locale: Locale): string {
  const [, last = ''] = /(\p{L}+) _+$/u.exec(quote) ?? [];
  const general = { pl: 'Co mówi dalej?', en: 'What does it say next?' };
  const word = last.toLowerCase();
  const isAddition = NOT_ONLY.test(quote) && ['ale', 'lecz', 'but'].includes(word);
  return AFTER[locale][isAddition ? { pl: 'i', en: 'and' }[locale] : word] ?? general[locale];
}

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
    value: (place, quote) => `Co materiał podaje ${place}pod hasłem „${quote}”?`,
    items: (place, quote) => `${saysPl(place)} mówi: „${quote}: …”. Co podaje dalej?`,
    list: (place, quote) => `${saysPl(place)} wymienia „${quote}”. Co jeszcze wymienia?`,
    ending: (place, quote) => `${saysPl(place)} mówi: „${quote}”. ${askForEnd(quote, 'pl')}`,
  },
  en: {
    condition: (place, quote) => `${saysEn(place)} says: “${quote}”. When, or on what condition?`,
    requirement: (place, quote) => `${saysEn(place)} gives a goal: “${quote}”. What does it take?`,
    outcome: (place, quote) => `${saysEn(place)} describes a case: “${quote}”. What happens then?`,
    exception: (place, quote) => `${saysEn(place)} says: “${quote}”. What exception does it give?`,
    number: (place, quote) => `${saysEn(place)} says: “${quote}”. Which number or date is missing?`,
    reason: (place, quote) => `${saysEn(place)} says: “${quote}”. What reason does it give?`,
    purpose: (place, quote) => `${saysEn(place)} says: “${quote}”. For what purpose?`,
    value: (place, quote) => `What does the material say ${place}under “${quote}”?`,
    items: (place, quote) => `${saysEn(place)} says: “${quote}: …”. What does it say next?`,
    list: (place, quote) => `${saysEn(place)} lists “${quote}”. What else does it list?`,
    ending: (place, quote) => `${saysEn(place)} says: “${quote}”. ${askForEnd(quote, 'en')}`,
  },
};

const PLACES: Readonly<
  Record<Locale, Readonly<Record<Passage['kind'], (about: string) => string>>>
> = {
  pl: {
    topic: (about) => `w części „${about}” `,
    term: (about) => `w opisie pojęcia „${about}” `,
  },
  en: {
    topic: (about) => `in the part “${about}” `,
    term: (about) => `in the entry for the term “${about}” `,
  },
};
const MAX_TITLE = 80;
const SAME_START = 25;
/** A quote of this length asks the same under every title. "ok. ___ zł" does not. */
const LONG_QUOTE = 40;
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
    ({ ask, quote, reference }) =>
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
        JSON.stringify([fact.ask, fact.ask === 'ending' ? null : fact.quote, squeezed]),
        ...(fact.quote.length >= LONG_QUOTE ? [fold(fact.quote)] : []),
      ],
    };
  });
}

function questionAbout({ ask, quote }: Fact, { about, kind }: Passage, locale: Locale): string {
  const title = shorten(quotable(about), MAX_TITLE);
  // The start of a slide without a title is its title.
  const isRepeated = title.length >= SAME_START && startOf(quote) === startOf(title);
  return WORDINGS[locale][ask](isRepeated ? '' : PLACES[locale][kind](title), quote);
}
