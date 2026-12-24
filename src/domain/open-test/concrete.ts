import { isSameWord, type Locale, type Word, wordsOf } from '../tutor/words';
import type { Passage } from './passages';

/** Words that are in every question and say nothing about what it asks. */
const EMPTY_WORDS: Readonly<Record<Locale, readonly Word[]>> = {
  pl: wordsOf(
    `a aby albo ale bez być był była było były by ci ciebie co czego czemu czy czym dla dlaczego dlatego do
    gdy gdzie go i ich ile im ja jak jaka jaki jakich jakie jakiej jakim ją je jego jej jest jeśli już każdy
    kiedy kto która które którego której który których lub ma mają masz może można na nad nie nim nich nią niej
    o od oraz po pod podczas przed przez przy są się swój swoimi swoje ta tak taki takie tam te tego tej ten to
    tu tych tym w we więc wiesz własne własnymi z za ze że
    chodzi dotyczy działa istnieje jeszcze krótko dokładnie materiał materiału materiale mówi mówią najważniejsza
    najważniejsze najważniejszego ważne ważny ważna ważnego kluczowe główne podstawowe ogólnie części część
    napisz nazwij podaj podaje pokaż polega powiedz przedstaw omów opisz opowiedz scharakteryzuj streść
    stosuje się wyjaśnij wymień wyraża zdefiniuj zinterpretuj znaczy oznacza rozumiesz rozumieć wiemy
    hasło hasłem hasła informacja informacje istota opis pojęcie pojęcia pojęciem pojęć rola sens
    słowa słowo słowami słów temat temacie tematu tematem termin określenie definicja znaczenie zagadnienie
    zagadnienia uwagę zwrócić warto`,
    'pl',
  ),
  en: wordsOf(
    `a about an and any are as at be been being briefly but by can could describe did discuss do does each
    explain for from give had has have how i if in into is it its me might must my of on or our own part say
    says should so some tell than that the their them there these they this those to us was we were what when
    where whether which who why will with word words would write you your concept concepts definition define
    detail general generally idea important importance information key main material matter matters mean meaning
    means most name notion passage phrase present role sense state summarise summarize term terms topic topics
    section understand understanding work works according`,
    'en',
  ),
};

/** What a question can ask about a thing, also when the material does not use the word. */
const FACETS: Readonly<Record<Locale, readonly Word[]>> = {
  pl: wordsOf(
    `cel czas data etap godzina koszt krok kwota liczba limit maksimum minimum miejsce odsetek powód procent
    próg przyczyna przykład różnica różni skutek stawka stopa termin udział warunek warunki wyjątek wymaganie
    wymagania wymóg wynik wysokość wzór zasada`,
    'pl',
  ),
  en: wordsOf(
    `amount cause condition consequence cost date deadline difference differ duration effect example exception
    formula goal limit maximum minimum number percentage purpose rate reason requirement result rule share step
    threshold time value`,
    'en',
  ),
};

/** "Co to jest", "What is": the start of a question about a bare name. */
const OPENERS: Readonly<Record<Locale, RegExp>> = {
  pl: /^\W*(?:co to (?:jest|są|znaczy)|(?:czym|kim) (?:jest|są)|co (?:oznacza|oznaczają|znaczy|znaczą)|co rozumiesz przez|jaka jest definicja|jak (?:definiuje|rozumie) się|zdefiniuj|(?:podaj|przytocz) definicję|(?:wyjaśnij|opisz|omów|podaj)(?: własnymi słowami)? (?:pojęci[ea]|termin|znaczenie|co to (?:jest|są)|czym (?:jest|są)|co (?:oznacza|znaczy)))(?!\p{L})/iu,
  en: /^\W*(?:what (?:is|are)|what (?:does|do)(?=.* mean\b)|what is meant by|define|give (?:the|a) definition of|(?:explain|describe)(?: in your own words)? (?:the (?:term|concept|notion|meaning)|what))(?!\p{L})/iu,
};
/** "Co oznacza dla firmy przekroczenie progu" asks about more than a name. */
const CONTEXT: Readonly<Record<Locale, RegExp>> = {
  pl: /(?<!\p{L})(?:dla|gdy|jeśli|jeżeli|podczas|według|zgodnie|wobec|między|spowodowan\p{L}*)(?!\p{L})/iu,
  en: /\b(?:for|when|if|during|according|between|caused)\b/i,
};
const MAX_NAME = 4;

const MIN_STATEMENT = 8;
const SAYS = /\p{L}{4}[.!](?:\s|$)|\s(?:nie|to|jest|są|ma|mają|is|are|has|have|not)\s/iu;

/** "Brak artefaktów nie dowodzi autentyczności obrazu" is a title that says something itself. */
const isStatement = (title: string): boolean =>
  !title.trim().endsWith('?') &&
  (SAYS.test(title) ||
    (!title.includes(':') && (title.match(/\p{L}{2,}/gu)?.length ?? 0) >= MIN_STATEMENT));

/**
 * The rule of every open-ended question, whoever wrote it: it asks about a thing that the material
 * says, not only about the title of a topic or a term.
 */
export function isConcrete(question: string, passage: Passage, locale: Locale): boolean {
  const { about, text, terms, question: own } = passage;
  if (addsNumber(question, materialOf(passage))) return false;

  const isIn = (words: readonly Word[]) => (word: Word) =>
    words.some((other) => isSameWord(word, other, locale));
  const isFacet = isIn(FACETS[locale]);
  const isTelling = (word: Word) => isFacet(word) || !isIn(EMPTY_WORDS[locale])(word);
  const said = wordsOf(question, locale).filter(isTelling);
  // A flashcard without a topic is titled with its own question.
  const title = about === own ? [] : wordsOf(about, locale);
  const rest = said.filter((word) => !isIn(title)(word));
  const isDefinition = asksForDefinition(question, said, locale) && !said.some(isFacet);
  if (isStatement(about) && !isDefinition && said.some(isIn(title))) {
    // The part of the statement that the question leaves out is its answer.
    if (title.filter(isTelling).some((word) => !isIn(said)(word))) return true;
  }
  if (rest.length === 0) return false;
  if (terms.some((term) => rest.every(isIn(wordsOf(term, locale))))) return false;
  if (isDefinition) return false;

  const isKnown = isIn(wordsOf([text, own ?? ''].join('\n'), locale));
  return rest.some(isKnown) || (rest.some(isFacet) && said.some(isKnown));
}

/** All that a question about the passage can take a number from. */
export const materialOf = ({ about, text, question }: Passage): string =>
  [about, text, question ?? ''].join('\n');

function asksForDefinition(question: string, said: readonly Word[], locale: Locale): boolean {
  return (
    OPENERS[locale].test(question) && !CONTEXT[locale].test(question) && said.length <= MAX_NAME
  );
}

/** A smaller number may count what the material lists: "trzy warunki", "3 warunki". */
const MAX_COUNTED = 12;

/** True when the text has a number that the material lacks. */
export function addsNumber(text: string, material: string): boolean {
  const known = numbersIn(material);
  return [...numbersIn(text)].some((number) => !known.has(number) && Number(number) > MAX_COUNTED);
}

/** "2 500 000", "2,500,000" and "2.500.000" are one number. */
function numbersIn(text: string): ReadonlySet<string> {
  const joined = text.replace(/(?<=\d)[ \u00A0\u202F.,](?=\d{3}(?!\d))/g, '');
  return new Set((joined.match(/\d+/g) ?? []).map((run) => run.replace(/^0+(?=\d)/, '')));
}

/** "444" and "4444" in one material: a digit was lost in one of them, and nobody can tell in which. */
export function doubtfulNumbers(passages: readonly Passage[]): (text: string) => boolean {
  const spelled = new Set(passages.flatMap(({ text }) => text.match(/\d{3,}/g) ?? []));
  return (text) =>
    (text.match(/(?<!\d)(\d)\1{2,}(?!\d)/g) ?? []).some(
      (number) => spelled.has(number.slice(1)) || spelled.has(`${number}${number.slice(0, 1)}`),
    );
}
