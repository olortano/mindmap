import { hasText, withoutMarkup } from '../course/sections';
import { fold } from '../knowledge/fold';
import { isSameWord, type Locale, type Word, wordsOf } from '../tutor/words';
import { isConcrete } from './concrete';
import type { Passage } from './passages';
import {
  isBalanced,
  isRow,
  type Line,
  linesOf,
  type Span,
  sentencesOf,
  withoutBrackets,
  withoutNoise,
} from './statements';

/** What a question asks for, the most specific first. */
export const ASKS = [
  'condition',
  'requirement',
  'outcome',
  'exception',
  'number',
  'reason',
  'purpose',
  'value',
  'items',
  'list',
  'ending',
] as const;
export type Ask = (typeof ASKS)[number];

/** One thing that the material says, and what a question may show of it. */
export interface Fact {
  readonly ask: Ask;
  /** Words of the material without the answer. A gap is `___`. */
  readonly quote: string;
  /** The place in the passage that holds the answer, as it is written there. */
  readonly reference: string;
  /** What stood in the gap of a question about a number. */
  readonly missing?: string;
}

interface Found {
  readonly ask: Ask;
  readonly quote: string;
  readonly answer: string;
  readonly place: Omit<Span, 'text'>;
  /** From 0 to 99. More comes first among facts of a kind. */
  readonly weight?: number;
}

export const GAP = '___';
const MAX_QUOTE = 220;

/** `known` is what the student sees above every question, such as the name of the subject. */
export function factsOf(passage: Passage, locale: Locale, known = ''): readonly Fact[] {
  const titles = passage.about.split(' · ');
  if (titles.some((title) => ABOUT_COURSE.test(title) || EXAMPLE.test(title))) return [];
  // As long as the material, so the places in both are the same.
  const text = withoutNoise(passage.text);
  const lines = linesOf(passage.text);
  const isTitle = (words: string) => isPartOf(words, passage.about, locale);
  const isDefinition = passage.kind === 'term' && lines.length === 1;
  const isShort = lines.length <= 2;
  const notes = passage.text.search(NOTES);
  const endOfSlide = notes < 0 ? passage.text.length : notes;
  const found = [
    ...factsOfTables(lines),
    ...factsOfLeads(text, lines, isTitle),
    ...lines
      .filter((line) => !isRow(line))
      .flatMap((line) =>
        factsOfLine(text, line, isTitle, {
          isDefinition,
          isShort,
          isFirst: line === lines[0],
          isItem: line.isItem,
        }),
      ),
  ].filter(
    (fact) =>
      isAskable(fact, passage, locale, known) &&
      isWhole(passage.text.slice(fact.place.start, fact.place.end)),
  );
  return found
    .filter((fact) => !found.some((other) => isRepeatOf(fact, other)))
    .map((fact) => ({ fact, rank: rankOf(fact, fact.place.start > endOfSlide) }))
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ fact: { ask, quote, answer, place } }) => ({
      ask,
      quote,
      ...(ask === 'number' ? { missing: answer } : {}),
      reference: passage.text.slice(place.start, place.end),
    }));
}

/** The end of a sentence that another question about the same sentence asks for already. */
function isRepeatOf(fact: Found, other: Found): boolean {
  if (fact.ask !== 'ending' || other.ask === 'ending') return false;
  if (fact.place.start !== other.place.start) return false;
  const [own, others] = [fact.answer, other.answer].map((text) => text.replace(/[\s.;!…]+$/, ''));
  return (
    own !== undefined && others !== undefined && (own.includes(others) || others.includes(own))
  );
}

/** Parts that list what a course holds, and teach nothing of it. */
const ABOUT_COURSE =
  /^\W*(?:agenda|plan (?:zajęć|wykład|kursu)|program (?:zajęć|przedmiotu|kursu)|tematy(?:ka)?$|zakres (?:materiału|do|tematyczny)|podsumowani[ea] zajęć|mapa myśli|lektur|literatura|bibliografia|[źż]ródła$|sources$|obowiązkowe|zalecane|dodatkowe$|efekty uczenia|treści programowe|kompetencje społeczne$|umiejętności$|wiedza$|ogłoszenia|zadania (?:z zajęć|do przećwiczenia)|syllabus|sylabus|reading list|bibliography|references|contents?(?: of the course)?$|course (?:plan|content|outline)|mind map|_|\S*_\S*_|krok \d+$|(?:wykład|zajęcia|spotkanie|lekcja|moduł|lecture|class|module)(?: nr)? ?(?:\d+|«[^»]*»|„[^”]*”)?$|po t(?:ych|ej) (?:zajęciach|lekcji)|efekty zajęć|opis zajęć|umi[eę]dzynarodowienie|zespół prowadzący|quiz$|do (?:wyjaśnienia|przemyślenia)$|pytania (?:do|na)|step \d+$|.*(?:harmonogram|zakres do samodzielnego))/iu;
/** The amounts of a made-up company are nothing to learn. */
const EXAMPLE = /^\W*(?:przykład|example|zadanie|exercise|arkusz ?\d+|sheet ?\d+)(?!\p{L})/iu;
/** What the material says about itself: its slides, its parts, and how far the student is. */
const ABOUT_ITSELF =
  /(?<!\p{L})(?:slajd|slide|agend|notatk|nietknięt|transkrypc|prezentacj\p{L}* (?:zaczyna|omawia|po angielsku|przedstawia)|(?:pierwsz|drug|trzeci|ostatni|zamykając|kolejn)\p{L}* (?:część|połowa) |część \d|(?:wykład|zajęcia|lekcja|szkolenie|kurs) (?:otwiera|zaczyna|omawia|obejmuj|kończy)|w (?:tym )?materia(?:le|łach)|materiał (?:nie|mówi|podaje)|w aplikacji|strona kursu|tekst nie|nie podaj[eą]|bez terminu|zaprasza(?:my|m)|zachęca(?:my|m)|dobry materiał do|nie zwlekaj|uzupełnij|(?:przejdziemy|przechodzimy) (?:do|teraz)|(?:następn|kolejn|czwart|trzeci|drug)\p{L}* (?:zajęciach|lekcj\p{L}+|spotkani\p{L}+)|nie komentujemy|interaktywnie|zacznijcie|omawiamy szczegółowo|w temacie \d|znajdziesz (?:tu|sylabus)|rozdział \d|twój wynik|sylabus|szczegółowo opisuje|kończy ją|instrukcja korzystania|część kursu|diagram|opracowanie własne|przegląd narzędzi|zad\. \d|quiz|login|logging in|zaloguj|hasło do|klik(?:nij|a|amy)|link (?:do|na)|adres e-mail|poradnik zawiera|praktyczne wskazówki|rozgrzewk|ćwiczeniu \p{L}?\d|wynikami|z planu wykład|podano|wybierz: |uprzejmie przypominam|zamieści(?:łem|łam|liśmy)|(?:zobaczy|sprawdzi|przyjrzy|prześledzi|uporządkuje|omówi|zajmie|pozna|dowie)my(?: się)?(?!\p{L}))|[—–-] ok$/iu;
/** "Definicje i różnice", "ich rola": it announces what a lecture says, and does not say it. */
const ANNOUNCED =
  /^(?:(?:ich|jej|jego|główne|podstawowe|the|its|their) )?(?:cele|nowa informacja|definicj[ae]|różnic[ae]|znaczenie|istota|rola|pojęci[ae]|metodyka|formy|wpływ|omówienie|wprowadzenie|aspekty|przykłady|charakterystyka|cechy|zasady|rodzaje|etapy|zalety|możliwości|korzyści|definitions?|differences?|meaning(?! that)|role|essence|examples|introduction|overview|characteristics)(?!\p{L})(?!.*(?:\d|: ))/iu;
/** A sentence that needs the one before it, or that lost its subject. */
const DEPENDENT =
  /^\W*(?:(?:\p{L}+ )?(?:ta|ten|te|ci|tę|tego|tej|tym|taki|taka|takie|this|these|those|such)|to|tam|wtedy|także|też|również|natomiast|jednak|tylko|kto|w każdym|część (?:pokazuje|mówi|wskazuje)|zgłoś to|ponadto|dlatego|on|ona|ono|oni|one|ich|jego|jej|innych|są|jest|ma|mają|był\p{L}*|i|ale|oraz|it|they|he|she|also|is|are|and|but|however|therefore|osób|któr\p{L}+|\p{L}+(?:ów|ych|ich))(?!\p{L})/iu;
/** "mały rower z …" under its title is a definition, and further down it is half a sentence. */
const HALF =
  /^(?:\p{Ll}\p{L}*(?:ują|ają)|mogą|można|przy|podobn\p{L}*|w|z|na|do|od|dla|po|bo|więc|że|aby)(?!\p{L})/u;
/** A link or an address stood here, or the sentence starts in the middle. */
const HOLE =
  /https?:|www\.|\S@\S|\s,|^\W*[,…]|\(\s*\)|^\.{3}|(?<!\p{L})(?:link$|tutaj|click here)|→|->|^\d{1,2}\s\p{Lu}|:\s*\.$/u;

const isWhole = (source: string) => !HOLE.test(source.trim());
/** Where the files are. The end of such a sentence teaches nothing. */
const ABOUT_FILES =
  /(?<!\p{L})(?:w aplikacji(?!\s\p{L}+ej)|blackboard|transkrypcj|plik(?!\p{L}*\scookie))/iu;
/** "Czym różni się", "Podaj przykład": it sets a task and gives no answer. */
const TASK =
  /^(?:jak|kim|komu|kogo|czym|czego|czy|dlaczego|gdzie|ile|jaki\p{L}*|co(?! najmniej)|podaj|ustal|oblicz|wyjaśnij|porównaj|omów|opisz|uzasadnij|zastanów|how|what|why|explain|compare|describe|calculate)\s/iu;
const NOTES = /\[(?:notatki|notes)\]/iu;
const SHORT_VALUE = 80;

/** What the speaker says beside a slide comes after the slide too. */
function rankOf({ ask, quote, answer, weight = 0 }: Found, isNote: boolean): number {
  // "Waga: 40%" makes a clearer question than any sentence with a gap.
  const isClear = ask === 'value' && answer.length <= SHORT_VALUE;
  const rank = ASKS.indexOf(isClear ? 'number' : ask) - (isClear ? 0.5 : 0);
  const isAside = isNote || ABOUT_FILES.test(`${quote} ${answer}`);
  return rank - weight / 100 + (isAside ? ASKS.length : 0);
}

/** An answer that the student can read in the title or in the quote is no answer. */
const squeezed = (text: string) => fold(text).replace(/[^\p{L}\p{N}]+/gu, '');

/** The first and the last slide, and the name that a spreadsheet gives its own sheet. */
const GREETING =
  /^\W*(?:dzień dobry|wita(?:m|my|j|jcie)|cześć|dziękuj\p{L}*|arkusz ?\d+|welcome|good morning|hello|thank you|sheet ?\d+)(?!\p{L})/iu;
/** An abbreviation or a word, not the "el" of a heading that the page broke. */
const NAMED = /\p{Lu}{2}|\p{L}{3}/u;
/** "___ min" beside a slide does not say what takes so long. */
const BARE_TIME = /^\W*(?:(?:ok|ca)\.?\s)?_+\W*(?:min|minut\p{L}*|godz|sek|ms|h|s)?\W*$/iu;
/** "gr01" in a plan of classes. */
const CODE = /^\p{L}{1,3}\d+$/u;
/** "na temat", "za pomocą": no question word fits the half of such a phrase. */
const PHRASE =
  /^(?:temat|pomoc|dużo|pierwsz|razu|określon|z? ?o\.o|podstaw|ramach|cel(?:u|em)|\p{L}*\s?interes|czas|trakcie|ciągu|lat(?!\p{L}{4})|poprzedni|rok|końc|względ|zakres|sposób|the (?:basis|end|case)|order|terms)/iu;
/** "Miejska: 40 zł. Górska: 60 zł.": the next label ends the answer. */
const NEXT_LABEL = /[.;]\s+(?:\d+[.)]\s)?\p{Lu}[^.:;]{2,40}:\s/u;

function isAskable(
  { ask, quote, answer }: Found,
  passage: Passage,
  locale: Locale,
  known: string,
): boolean {
  if (!hasText(answer) || !isConcrete(quote, passage, locale)) return false;
  if (TASK.test(quote) || ABOUT_ITSELF.test(`${quote} ${answer}`)) return false;
  if (ask !== 'items' && ANNOUNCED.test(answer.trim())) return false;
  if (
    GREETING.test(quote) ||
    !NAMED.test(quote) ||
    BARE_TIME.test(quote) ||
    CODE.test(answer.trim())
  )
    return false;
  // The first slide of a lecture repeats the name of the subject, at times without spaces.
  if (squeezed(known).includes(squeezed(quote))) return false;
  const shown = wordsOf([known, passage.about, quote].join(' '), locale);
  const isNew = (word: Word) => !shown.some((other) => isSameWord(word, other, locale));
  const words = wordsOf(answer, locale).filter(isTelling);
  // A half of "12.05.2020" in the title is a hint too good.
  if (ask === 'ending' && ABOUT_FILES.test(`${quote} ${answer}`)) return false;
  if (ask === 'number') return words.every(isNew);
  return words.filter(isNew).length >= (ask === 'ending' ? 2 : 1);
}

const isTelling = ({ spellings: [word] }: Word) => word.length > 3 || /\d/.test(word);

const isLead = ({ text }: Line) => text.endsWith(':');

// --- Rows of a table

function factsOfTables(lines: readonly Line[]): readonly Found[] {
  let header: readonly string[] | null = null;
  return lines.flatMap((line, index) => {
    if (!isRow(line)) {
      header = null;
      return [];
    }
    const cells = line.text.split(' | ').map((cell) => cell.trim());
    const isFirst = index === 0 || !isRow(lines[index - 1] as Line);
    if (isFirst && isHeader(cells, lines[index + 1])) {
      header = cells;
      return [];
    }
    // The first row may still be a header, only of another length than the rows.
    if (isFirst && lines[index + 1]?.text.includes(' | ') && header === null && !isNamed(cells)) {
      return [];
    }
    if (header !== null && header.length !== cells.length) return [];
    return factsOfRow(line, namedCells(cells, header));
  });
}

const isHeader = (cells: readonly string[], next: Line | undefined) =>
  next !== undefined &&
  isRow(next) &&
  next.text.split(' | ').length === cells.length &&
  cells.every((cell) => /^[^\d.;]{2,30}$/.test(cell) && countWords(cell) <= 3);

interface Cell {
  readonly name: string | null;
  readonly value: string;
}

const NAMED_CELL = /^([^:]{2,40}): (.+)$/;
const isNamed = (cells: readonly string[]) => cells.every((cell) => NAMED_CELL.test(cell));

/** "Rower: miejski | Cena: 40 zł" brings the names of its columns along. */
function namedCells(cells: readonly string[], header: readonly string[] | null): readonly Cell[] {
  const named = cells.map((cell) => NAMED_CELL.exec(cell));
  if (named.every((parts) => parts !== null)) {
    return named.map((parts) => ({ name: parts[1] ?? null, value: parts[2] ?? '' }));
  }
  return cells.map((value, index) => ({ name: header?.[index] ?? null, value }));
}

function factsOfRow(place: Line, cells: readonly Cell[]): readonly Found[] {
  const key = cells.find(({ value }) => /\p{L}{2}/u.test(value));
  if (key === undefined || key.value.length > MAX_LABEL) return [];
  const others = cells.filter((cell) => cell !== key && saysMuch(cell.value));
  // Two columns are often two lists side by side, and only an amount surely belongs to its row.
  if (cells.length === 2 && !others.every(({ value }) => /\d/.test(value))) return [];
  if (others.some(({ value }) => AUTHOR.test(value))) return [];
  if (others.some(({ name }) => name === null)) {
    // Without the names of the columns, two values do not say what they are.
    if (cells.length !== 2) return [];
    const answer = others.map(({ value }) => value).join(' | ');
    return [{ ask: 'value', quote: readable(key.value), answer, place }];
  }
  return others.map(({ name, value }) => ({
    ask: 'value',
    quote: readable(`${key.value} · ${name}`),
    answer: value,
    place,
  }));
}

// --- A text with a colon and the lines below it

type IsTitle = (words: string) => boolean;

function factsOfLeads(text: string, lines: readonly Line[], isTitle: IsTitle): readonly Found[] {
  return lines.flatMap((line, index) => {
    if (!isLead(line)) return [];
    const items = itemsBelow(lines, index);
    const last = items.at(-1);
    const lead = sentencesOf(text, line).at(-1);
    if (last === undefined || lead === undefined || lead.text.length > MAX_QUOTE) return [];
    const quote = lead.text.replace(/:$/, '');
    if (isTitle(quote)) return isCutShort(items) || !isRealList(items) ? [] : listOf(items);
    if (EMPTY_LABEL.test(quote)) return [];
    if (isCutShort(items) || !isRealList(items)) return [];
    const answer = items.map((item) => item.text).join('\n');
    const place = { start: lead.start, end: last.end };
    return [{ ask: askOfLabel(quote), quote: readable(quote), answer, place }];
  });
}

/** Lines without a bullet or a mark at the end are the boxes of a diagram. */
const isRealList = (items: readonly Line[]) =>
  items.length <= MAX_ITEMS &&
  new Set(items.map(({ text }) => text)).size === items.length &&
  items.every(({ text, isItem }) => isItem || /[.;,!]$/.test(text));

/** The list goes on where the page or the slide ended. */
function isCutShort(items: readonly Line[]): boolean {
  const last = items.at(-1)?.text ?? '';
  const isMarked = items.slice(0, -1).some(({ text }) => /[;,]$/.test(text));
  const isOnlyFirst = items.length === 1 && (items[0]?.isItem || /^(?:a\)|1[.)])|,$/.test(last));
  return isOnlyFirst || /,$/.test(last) || (isMarked && !/[.!)]$/.test(last));
}

/** "Termin" is an entry, and "Zaliczenie składa się z" is a sentence that goes on. */
const askOfLabel = (label: string): Ask =>
  countWords(label) <= 5 && !SENTENCE.test(label) ? 'value' : 'items';

function itemsBelow(lines: readonly Line[], lead: number): readonly Line[] {
  const items: Line[] = [];
  for (const line of lines.slice(lead + 1)) {
    const last = items.at(-1);
    if (isLead(line)) break;
    const isApart = last !== undefined && last.paragraph !== line.paragraph;
    if (isApart && !/[,;]$/.test(last.text) && !(last.isItem && line.isItem)) break;
    items.push(line);
  }
  return items;
}

const MAX_ITEMS = 15;

/** The items under a colon that only repeats the title, so the question shows the first of them. */
function listOf(items: readonly Line[]): readonly Found[] {
  const [first, ...others] = items;
  const last = others.at(-1);
  if (first === undefined || last === undefined) return [];
  if (items.length < 3 || items.length > MAX_ITEMS || first.text.length > MAX_QUOTE) return [];
  const answer = others.map(({ text }) => text).join('\n');
  if (isGrid(answer)) return [];
  const place = { start: first.start, end: last.end };
  return [{ ask: 'list', quote: readable(first.text), answer, place }];
}

/** The cells of a table without its rows: "easy hard easy easy hard". */
function isGrid(text: string): boolean {
  const words = fold(text).match(/\p{L}{3,}/gu) ?? [];
  return words.length >= 8 && new Set(words).size < words.length * 0.6;
}

// --- A line of prose

const MAX_LABEL = 80;
/** They say what kind of a text follows, not what it is about. */
const EMPTY_LABEL =
  /^(?:(?:główna |ważna |main )?(?:porównanie .*|przykład .*|ćwiczenie \d+|data wpisu|elementy \p{L}+|pamiętaj|zapamiętaj|podsumowanie|ćwiczenie|zadanie|krok \d+|wypełnij.*|remember|summary|exercise|step \d+|uwaga|definicja|przykład|przykłady|teza|zasada|opis|wniosek|treść|[źż]ródło|cytat|czas|wynik|score|na podstawie|based on|autor.*|author.*|w szczególności|w tym|e-?mail|telefon|grupa \d+|quote|source|note|definition|example|thesis|principle|description|pytanie|question|np\.?))$/iu;

interface Label {
  readonly text: string;
  /** With the colon and the space behind it. */
  readonly length: number;
  readonly isDash: boolean;
}

function labelOf(text: string): Label | null {
  const bare = withoutBrackets(text);
  const colon = /^([^:.;?!]{2,100}):\s+(?=\S)/u.exec(bare);
  const dash = /^([^:.;?!,–—]{2,60})\s[–—-]\s(?=\S)/u.exec(bare);
  const isEntry =
    dash !== null && countWords(dash[1] ?? '') <= 5 && countWords(bare.slice(dash[0].length)) >= 2;
  const found = colon ?? (isEntry ? dash : null);
  if (found === null) return null;
  const label = text.slice(0, found[1]?.length ?? 0).trim();
  // "słodko – kwaśny" is one word.
  return /\p{L}{2}/u.test(label) && isBalanced(label) && !/\p{L}{3}(?:czno|sko|owo)$/u.test(label)
    ? { text: label, length: found[0].length, isDash: found !== colon }
    : null;
}

function factsOfLine(
  text: string,
  line: Line,
  isTitle: IsTitle,
  kind: KindOfText,
): readonly Found[] {
  const factsIn = (place: Omit<Span, 'text'>) =>
    sentencesOf(text, place).flatMap((sentence) => factsOfSentence(sentence, kind));
  const label = labelOf(text.slice(line.start, line.end));
  // The end of "Są dwie metody. Przykłady:" belongs to the lines below.
  if (label === null) return factsIn(line);
  const start = line.start + label.length;
  const own = factsIn({ start, end: line.end });
  const quote = readable(withoutMarkup(label.text));
  const next = NEXT_LABEL.exec(text.slice(start, line.end));
  const end = next === null ? line.end : start + next.index + 1;
  const answer = withoutMarkup(text.slice(start, end));
  const isUnanswered = /[?:]$/.test(answer);
  if (EMPTY_LABEL.test(quote) || isTitle(quote) || !saysMuch(answer) || isUnanswered) return own;
  // "Klub prosi o kask – to ważne" is a sentence, and not an entry.
  if (askOfLabel(quote) === 'items') return own;
  if (AUTHOR.test(answer)) return own;
  if (!saysValue(answer) || EMPTY_END.test(answer) || /!$/.test(answer)) return own;
  // "Klub – nowe rowery" is a line of a diagram.
  if (label.isDash && (countWords(answer) < 3 || /^\p{Ll}/u.test(quote))) return own;
  return [{ ask: askOfLabel(quote), quote, answer, place: { start: line.start, end } }, ...own];
}

/** Not the year of a report, and not "MP3". */
const AMOUNT = /(?<![\p{L}\d.])(?!(?:19|20)\d{2}(?!\d))\d/u;
/** A subtitle after a colon has no verb, no number and no full stop. */
const saysValue = (answer: string) =>
  /\p{Ll}|\d/u.test(answer) &&
  (hasVerb(answer) || AMOUNT.test(answer) || (/[.;]$/.test(answer) && countWords(answer) >= 3));

/** "Jan Kowalski, 2004" */
const AUTHOR = /^\p{Lu}[^.:;]{2,60},? (?:19|20)\d{2}$/u;
const saysMuch = (value: string) => /\d|\p{L}{4}/u.test(value);

type Finder = (sentence: Span, bare: string) => readonly Found[];

const CONDITION =
  /,?\s(?:(?:a|i|oraz|tylko|dopiero|only)\s)?(?:(?:wtedy|wówczas|w (?:sytuacj\p{L}+|przypadk\p{L}+|razie|chwili|momencie)),?\s)?(?<!(?:nawet|podczas|chyba|teraz|even|as|check|know)\s)(?:jeśli|jeżeli|gdy|o ile|pod warunkiem,? że|if|when|provided that|as long as)\s/iu;
const REASON = /,?\s(?:ponieważ|gdyż|bo|bowiem|dlatego,? że|z powodu|because(?: of)?|due to)\s/iu;
const PURPOSE =
  /(?<!(?:prawo|chce|chcą|wymaga|wymagają|ważne|istotne|prosi|proszę|sprawia|sprawi|tak|potrzeba|trzeba|zależy|dba|dbają|oczekuje|zaleca|mimo|powoduje|poproszon[yaei]))(?:,\s(?:aby|żeby|by|po to,? (?:aby|by|żeby))|,?\s(?:w celu|in order to|so that))\s/iu;
const EXCEPTION = /,?\s(?:chyba,? że|z wyjątkiem|z wyłączeniem|except(?: for)?|unless)\s/iu;

const CLAUSES: readonly Finder[] = [
  number,
  cutBefore('condition', CONDITION),
  cutBefore('exception', EXCEPTION),
  cutBefore('reason', REASON),
  cutBefore('purpose', PURPOSE),
  opening(
    'outcome',
    /^(?:jeśli|jeżeli|gdy|o ile|w przypadku|w przypadkach|if|when|in case of)\s/iu,
  ),
  opening('requirement', /^(?:aby|żeby|by|w celu|in order to)\s/iu),
];

interface KindOfText {
  /** All that a term has. It says something with its title, so it needs no verb of its own. */
  readonly isDefinition: boolean;
  /** So short that its title tells what an amount in it is. */
  readonly isShort: boolean;
  /** The first line goes on from the title. */
  readonly isFirst: boolean;
  /** A point of a list is whole without a full stop. */
  readonly isItem: boolean;
}

function factsOfSentence(sentence: Span, kind: KindOfText): readonly Found[] {
  const { isDefinition, isShort, isFirst } = kind;
  const { text } = sentence;
  const bare = withoutBrackets(text);
  if (POINTING.test(bare) || /\s(?:wyd|red|(?!\p{Script=Greek})\p{L})\.$/u.test(text)) return [];
  if (/^\d+[–-]\d+\s[–—-]\s/.test(text)) return [];
  if (NOTHING.test(text) || /[?:]["”»)]?$/.test(text)) return [];
  if (isDefinition) {
    return [...CLAUSES.flatMap((find) => find(sentence, bare)), ...ending(sentence, bare, kind)];
  }
  if (DEPENDENT.test(text)) return [];
  if (!isReadable(text)) return [];
  if (!hasVerb(bare)) return isShort && text.length <= MAX_MEASURE ? measure(sentence, bare) : [];
  if (/^\W*\p{Ll}/u.test(text) && (!isFirst || HALF.test(text))) return [];
  return [...CLAUSES.flatMap((find) => find(sentence, bare)), ...ending(sentence, bare, kind)];
}

/** "do 200 ms" says enough under its title. */
const measure: Finder = (place, bare) =>
  number(place, bare).filter(({ weight, quote }) => weight === 1 && !/_ ?min/.test(quote));

const MAX_MEASURE = 60;
/** "Klub zna tę trasę": which one, says another sentence. "Tę samą trasę" points at nothing. */
const POINTING =
  /(?<!\p{L})(?:ta|taka|taki|tę|taką|tej|tych|tego samego|this|these|such) (?!sam(?:a|ą|ej|ych)(?!\p{L}))\p{L}{4,}(?![\p{L},])/iu;
const NOTHING = /^(?:brak (?:danych|informacji)|no (?:data|information))(?!\p{L})/iu;

/** A finite verb, by the common endings and by the common verbs without one. A title has none. */
const VERBS_PL = [
  'jest|są|ma|mają|może|mogą|musi|muszą|można|trzeba|należy|warto|będzie|będą|daje|dają|bierze|biorą|działa|biegnie|czeka|czekają|płynie|mija|trwa|trwają|bada|badają|stoi|stoją|rośnie|rosną|maleje|spada|traci|ponosi|to',
  String.raw`był[aoiy]?|powin\p{L}+|został[aoiy]?|zosta(?:je|ją|nie|ną)|\p{L}{2,}(?:uje|ują|ujemy|uj|aje|ają|eje|eją|ywa|iwa|awia|awiają|iemy|ymy|amy|isz|esz|asz|ysz|ało|iło|yło|ano|iono|ęto)`,
  String.raw`\p{L}{2,}(?:ał|ała|ali|ały|ił|iła|ili|iły|ył|yła|yli)(?=\s)`,
  String.raw`\p{L}*(?:wynos|prowadz|chron|płac|rob|mów|dziel|stanow|pochodz|groz|różn|wchodz|zachodz|przychodz|widz|twierdz|mieśc)(?:i|ą)|(?:dotycz|służ|tworz|zależ|licz|łącz|ucz|wierz|kończ|leż|znacz|ważn)(?:y|ą)`,
  String.raw`\p{L}*(?:zawier|wymag|podleg|określ|pozwal|poleg|pomag|zwrac|wrac|powst|umożliwi|otrzym|wspier|składa|opier|sprawdz|wykon|zapewni|spełni|zmieni|używ|zamyk|otwier|ogranicz|zwiększ|zmniejsz|ułatwi|utrudni|wyjaśni|stawi|oznacz|obniż|podnos|korzyst|pyt|czyt|kup|sprzed|szuk|ocen|rozumi|trzym|tract)(?:a|ają|ą)`,
];
const VERBS_EN = [
  'is|are|was|were|has|have|had|can|cannot|must|may|might|will|would|does|did|should',
  '(?:cost|cover|need|come|swim|open|clos|giv|tak|get|mak|pay|mean|show|hold|keep|start|last|work|help|ris|fall|grow|lead|depend|includ|requir|allow|provid|appl[iy]|measur|contain|describ|increas|decreas|shift|lie|say|buy|sell|mov|reduc|rais|caus|lower|equal|remain|becom|differ|compar|reject|stay|goes|run|leav|clean|tell|know|want|bring|learn|exceed|fail|respond|repair|not|connect|convert|consist|refer|belong|produc|creat|return|support|explain|represent|identif[iy]|assum|follow|improv|enabl|happen|vary|organi[sz]|combin)(?:e|es|s|ed|d)?',
];
const NOUNS = 'rodzaje|kraje|zwyczaje|koleje|nadzieje|dzieje';
const wholeWord = (words: readonly string[]) =>
  new RegExp(String.raw`(?<!\p{L})(?!(?:${NOUNS})(?!\p{L}))(?:${words.join('|')})(?!\p{L})`, 'iu');
const VERB_PL = wholeWord(VERBS_PL);
const VERB_EN = wholeWord(VERBS_EN);
/** In a label "return" and "cost" are nouns. */
const SENTENCE = wholeWord([...VERBS_PL, ...VERBS_EN.slice(0, 1)]);

/** "Start" and "help" are nouns in a Polish sentence. */
const hasVerb = (text: string) =>
  VERB_PL.test(text) || (!/[ąćęłńóśźż]/iu.test(text) && VERB_EN.test(text));

/** Not a slide in capitals or a row of names and numbers. */
function isReadable(text: string): boolean {
  const all = text.split(/\s+/).filter(hasText);
  const words = all.filter((word) => /^\W*\p{L}/u.test(word));
  const capitals = words.slice(1).filter((word) => /^\W*\p{Lu}/u.test(word)).length;
  return words.length >= 4 && capitals <= words.length * 0.4 && words.length >= all.length * 0.65;
}

/** "Wskaźnik mówi, jeśli …": what it says is missing, not when it says so. */
const SAYING =
  /(?<!\p{L})(?:mów\p{L}+|pokazuj\p{L}+|określa\p{L}*|informuj\p{L}+|oznacza\p{L}*|wiadomo|says?|tells?(?: us)?|shows?|means?)(?:\s\p{L}{1,4})?$/iu;

/** "Klub wymaga, aby", "nie musisz czekać, aby": no purpose follows. */
const DEMAND = /(?<!\p{L})(?:wymaga(?:ne)?|nie mus\p{L}+|zaleca|oczekuje|do not need)(?!\p{L})/iu;

/** What comes before the words that start the answer. */
function cutBefore(ask: Ask, marker: RegExp): Finder {
  return (place, bare) => {
    const { text } = place;
    const found = marker.exec(bare);
    if (found === null) return [];
    const head = text.slice(0, found.index);
    const answer = text.slice(found.index + found[0].length);
    // "Rabat to 8%, a gdy …" is about another case.
    if (/^,?\sa\s/i.test(found[0]) || (ask === 'purpose' && DEMAND.test(head))) return [];
    if (countWords(head) < 2 || countWords(answer) < 2 || head.length > MAX_QUOTE) return [];
    if (!hasVerb(head)) return [];
    if (!isBalanced(head) || !isClosed(head) || SAYING.test(head)) return [];
    return [{ ask, quote: readable(head), answer, place }];
  };
}

/** A sentence that starts with a condition or a purpose, up to its comma. */
function opening(ask: Ask, start: RegExp): Finder {
  return (place, bare) => {
    if (!start.test(bare)) return [];
    const { text } = place;
    const comma = /,\sto\s/.exec(bare) ?? COMMA_OF_CLAUSE.exec(bare);
    if (comma === null) return [];
    const quote = text.slice(0, comma.index);
    const answer = text.slice(comma.index + 1);
    // "Gdy brak dowodu, albo …, albo …": the first choice is in the quote already.
    if (/(?<!\p{L})(?:albo|bądź|either)(?!\p{L})|:\s/iu.test(quote)) return [];
    if (countWords(quote) < 4 || countWords(answer) < 2 || quote.length > MAX_QUOTE) return [];
    return [{ ask, quote: readable(quote), answer, place }];
  };
}

const COMMA_OF_CLAUSE =
  /(?<=\S\s\S+\s?\S*),\s(?!(?:\p{L}{1,3}\s)?(?:któr\p{L}+|że|aby|by|gdy|jeśli|jeżeli|gdzie|co|jak|a|i|ale|lub|oraz|czyli|np|which|that|who|and|or|but)[\s.,])/iu;

const MONTHS =
  'stycznia|lutego|marca|kwietnia|maja|czerwca|lipca|sierpnia|września|października|listopada|grudnia|January|February|March|April|May|June|July|August|September|October|November|December';
const DIGITS = String.raw`\d+(?:[ \u00A0]\d{3}(?!\d)|[.,:/]\d+)*`;
const HOUR = String.raw`\d{1,2}:\d{2}`;
/** "12 maja 2020", "3–5", or "12.05.2020, 10:00–11:30", which is one answer. */
const NUMBER = new RegExp(
  String.raw`(?<![\p{L}\p{N}/.,:_\])–-])(?:\d{1,2}\.\d{1,2}\.\d{4},\s${HOUR}(?:[–-]${HOUR})?|${DIGITS}(?:\s?[–-]\s?${DIGITS})?(?:\s(?:${MONTHS})(?:\s\d{4})?)?)(?![\p{L}\p{N}/]|[–-]\p{L})`,
  'gu',
);
/** The number of a slide, a chapter, an article of a law or an exercise is no fact to remember. */
const COUNTED_THING =
  /(?<!\p{L})(?:slajd\p{L}*|s|str|strona|rozdz\p{L}*|art|ust|pkt|§|nr|poz\p{L}*|lit|zjazd\p{L}*|zaję\p{L}*|wykład\p{L}*|zadani\p{L}*|ćwiczeni\p{L}*|przykład\p{L}*|kart\p{L}* pracy|pytani\p{L}*|krok\p{L}*|etap\p{L}*|faz\p{L}*|moduł\p{L}*|tabel\p{L}*|kolumn\p{L}*|rys|sal[aię]|pok|slides?|chapters?|pages?|sections?|no|fig|figure|table|step|room|lecture|exercise)\.?\s?[\d\s,–-]*(?:(?:i|oraz|lub|and|or)\s)?$/iu;
/** "Windows 11", "Web 3.0", "TOP 20": the number belongs to a name. */
const NAME = /(?:\s\p{Lu}[\p{L}\p{N}]*|(?<!\p{L})\p{Lu}{2,})\s$/u;
const UNIT =
  /^\s?(?:%|proc|zł|PLN|EUR|euro|USD|€|\$|tys|mln|mld|lat|dni|tyg|miesi|godz|min|ms|osób|punkt|pkt|years?|days?|weeks?|months?|hours?|people|points?|percent)/iu;

function number(place: Span, bare: string): readonly Found[] {
  const { text } = place;
  const found = [...bare.matchAll(NUMBER)].filter(({ 0: value, index }) => {
    const before = bare.slice(0, index);
    if (COUNTED_THING.test(before) || NAME.test(before)) return false;
    // "Poradnik 2.0" at the start is a name too.
    if (/^\d\.\d$/.test(value) && /^\p{Lu}\p{L}+\s$/u.test(before)) return false;
    // "2. Hamulce", "1 lub 2": the number of an item, and a count that is a guess.
    if (index === 0 && /^[.)]/.test(bare.slice(value.length))) return false;
    if (/^\d$/.test(value) && !UNIT.test(bare.slice(index + value.length))) return false;
    // "4 Tytuł": the number of a heading.
    if (index === 0 && /^\s\p{Lu}/u.test(bare.slice(value.length))) return false;
    // "12–15 – …": the pages of a source.
    if (index === 0 && /^\s[–—-]\s/.test(bare.slice(value.length))) return false;
    // "Wydawnictwo, 2020"
    if (/^(?:19|20)\d{2}$/.test(value) && (!hasVerb(bare) || /,\s$/.test(before))) return false;
    return bare.split(value).length === 2;
  });
  const hasUnit = ({ 0: value, index }: RegExpExecArray) =>
    UNIT.test(bare.slice(index + value.length));
  const best = found.find(hasUnit) ?? found[0];
  if (best === undefined) return [];
  const [value] = best;
  if (best.index > MAX_QUOTE) return [];
  const gapped = `${text.slice(0, best.index)}${GAP}${text.slice(best.index + value.length)}`;
  const quote = readable(clipAround(gapped, best.index));
  // "do 200 ms" says enough under its title, and "15." does not.
  if (countWords(quote) < (hasUnit(best) ? 1 : 4)) return [];
  return [{ ask: 'number', quote, answer: value, place, weight: hasUnit(best) ? 1 : 0 }];
}

/** Where a sentence can stop, the best first. */
const CUTS: readonly RegExp[] = [
  /,\s(?:lecz|a nie|ale|tylko|but|not)\s/giu,
  /(?<=\p{L}),\s|\s[–—]\s|:\s/gu,
  /\s(?:na|do|od|przez|dla|po|przed|między|ze?|we?|za|pod|nad|o|i|oraz|lub|albo|to|of|for|by|from|with|into|on|in|and|or|is|are)\s/giu,
  /\s(?!(?:i|oraz|lub|albo|and|or)\s|[(–—-])/giu,
];
const MIN_START = 12;
const MIN_ENDING = 8;
/** In a shorter sentence the end is a guess, or stands in the title. */
const MIN_WORDS = 6;
/** The title says what the only sentence below it is about. */
const MIN_WORDS_UNDER_TITLE = 4;
/** "Wyjaśniamy, dlaczego …", "zasady, na których stoi": the end says no more than the start. */
const EMPTY_END =
  /^(?:\p{L}{1,3} )?(?:dlaczego|jak|jaki\p{L}*|czy|co|czego|czym|gdzie|kiedy|któr\p{L}+|why|how|what|which|where|when|whose)(?!\p{L})/iu;
const MAX_ENDING = 110;

/** The last resort: the student ends the sentence. One fact for each kind of a cut. */
function ending(place: Span, bare: string, kind: KindOfText): readonly Found[] {
  const { isDefinition, isShort, isFirst, isItem } = kind;
  const text = place.text.replace(/[\s.;!…]+$/, '');
  // A long remark in brackets at the end comes with the answer.
  const { length } = bare.replace(/\s\(_*\)[\s.;!…]*$/, '').replace(/[\s.;!…]+$/, '');
  const isFair = (at: number) =>
    at >= length * 0.4 && length - at >= MIN_ENDING && length - at <= MAX_ENDING;
  const isVerbal = hasVerb(bare);
  if (countWords(text) < (isDefinition || (isShort && isFirst) ? MIN_WORDS_UNDER_TITLE : MIN_WORDS))
    return [];
  // Without its mark the sentence may go on where the slide ended.
  if (!isDefinition && !isItem && !/[.;!][)"”»]?$/.test(place.text)) return [];
  return CUTS.flatMap((pattern, kind): readonly Found[] => {
    const cuts = [...bare.matchAll(pattern)]
      .map(({ 0: found, index }) => index + found.length)
      .filter(
        (at) =>
          isFair(at) &&
          (kind > 1 || countWords(text.slice(at)) >= 2) &&
          !(kind > 1 && PHRASE.test(text.slice(at))) &&
          !EMPTY_END.test(text.slice(at)),
      );
    if (cuts.length === 0) return [];
    const at = cuts.reduce((best, cut) =>
      Math.abs(cut - length * 0.6) < Math.abs(best - length * 0.6) ? cut : best,
    );
    const head = text.slice(0, at).trim();
    if (head.length > MAX_QUOTE) return [];
    const answer = text.slice(at);
    if (countWords(head) < 2 || head.length < MIN_START) return [];
    if (
      /(?<!\p{L})(?:się|dlaczego|jak|czy|co|gdzie|kiedy|że|why|how|what|that|which)$/u.test(head) ||
      !(isDefinition || hasVerb(head))
    )
      return [];
    const weight =
      (CUTS.length - kind) * 2 +
      (isVerbal ? 3 : 0) +
      (countWords(text) >= 8 ? 2 : 0) +
      (countWords(answer) >= 2 ? 2 : 0);
    return [{ ask: 'ending', quote: readable(`${head} ${GAP}`), answer, place, weight }];
  });
}

// --- Words

const countWords = (text: string) => text.match(/\p{L}{2,}/gu)?.length ?? 0;

/** Not "Dla spółki, " or "Rośnie i ": the main part of the sentence comes later. */
const isClosed = (text: string) =>
  !/:$|(?<!\p{L})(?:i|a|oraz|lub|albo|że|ale|to|nie|and|or|that|but|not|jest|są|is|are)$/iu.test(
    text,
  ) &&
  (hasVerb(text) || !/^(?:dla|przy|for|with)\s/iu.test(text));

function isPartOf(words: string, title: string, locale: Locale): boolean {
  const own = wordsOf(title, locale);
  return wordsOf(words, locale).every((word) => own.some((same) => isSameWord(word, same, locale)));
}

/** Quotation marks inside a quote would end it early. */
export function quotable(quote: string): string {
  const text = quote
    .replace(/[„“](?=\S)|(?<=^|[\s(])["”](?=\S)/gu, '«')
    .replace(/["”“„]/g, '»')
    .replace(/\s+/g, ' ')
    .trim();
  return text.split('«').length === text.split('»').length ? text : text.replace(/[«»]/g, '');
}

const readable = (quote: string) => quotable(quote.replace(/[\s,;:–—-]+$/, ''));

function clipAround(text: string, at: number): string {
  if (text.length <= MAX_QUOTE) return text;
  const to = Math.min(text.length, at + MAX_QUOTE / 2);
  const after = text.slice(at, to);
  const stop =
    to === text.length ? after.length : Math.max(after.lastIndexOf(', '), after.lastIndexOf(' '));
  return `${text.slice(0, at + stop)}${to === text.length ? '' : '…'}`;
}
