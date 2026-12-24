import { hasText, withoutMarkup } from '../course/sections';
import { fold } from '../knowledge/fold';
import { isSameWord, type Locale, type Word, wordsOf } from '../tutor/words';
import { isConcrete } from './concrete';
import type { Passage } from './passages';
import { MAX_REFERENCE } from './reference';
import {
  isBalanced,
  isRow,
  type Line,
  linesOf,
  type Span,
  sentencesOf,
  spanOf,
  withoutBrackets,
  withoutHoles,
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
  'name',
  'items',
  'list',
  'series',
  'object',
  'comparison',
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
  /** What the student has to name. */
  readonly name?: string;
  /** "Czego wymaga", when the student has to say what a verb is about. */
  readonly asked?: string;
  /** How many points of a list the student has to name. */
  readonly count?: number;
}

interface Found {
  readonly ask: Ask;
  readonly quote: string;
  readonly answer: string;
  readonly place: Omit<Span, 'text'>;
  readonly count?: number;
  readonly asked?: string;
  /** The answer when it stands in the title, and not in the text. */
  readonly title?: string;
  /** From 0 to 99. More comes first among facts of a kind. */
  readonly weight?: number;
}

export const GAP = '___';
const MAX_QUOTE = 220;

/** `known` is what the student sees above every question, such as the name of the subject. */
export function factsOf(passage: Passage, locale: Locale, known = ''): readonly Fact[] {
  const titles = passage.about.split(' · ');
  if (titles.some((title) => ABOUT_COURSE.test(title) || EXAMPLE.test(title))) return [];
  if (/^\W*(?:przykład|example):/iu.test(passage.within ?? '')) return [];
  // "Kasia, 29 lat" is made up.
  if (/^\p{Lu}\p{Ll}+, \d{2} (?:lat|years)/u.test(passage.about)) return [];
  if (/:\s?\?$/.test(passage.about) || EXERCISES.test(passage.within ?? '')) return [];
  const source = withoutHoles(passage.text);
  // As long as the source, so the places in both are the same.
  const text = withoutNoise(source);
  const lines = linesOf(source);
  const tellingOf = (words: string) => wordsOf(words, locale).filter(isTelling).length;
  const isTitle = (words: string) => isPartOf(words, passage.about, locale);
  // "Hamulce" under "Hamulce i opony" is one of two things.
  const isWholeTitle = (words: string) =>
    isTitle(words) &&
    !(/\s(?:i|oraz|and)\s/.test(passage.about) && tellingOf(words) < tellingOf(passage.about));
  const notes = source.search(NOTES);
  const endOfSlide = notes < 0 ? source.length : notes;
  return [
    ...factsOfTables(lines),
    ...factsOfLeads(text, lines, isTitle),
    ...factsOfTitledList(lines, passage),
    ...factsOfDescription(text, lines, passage, locale),
    ...factsOfAuthor(text, lines, passage),
    ...lines
      .filter((line) => !isRow(line))
      .flatMap((line, index, all) =>
        factsOfLine(
          text,
          line,
          isWholeTitle,
          {
            isItem: line.isItem,
            isOneOfEntries: all.filter((other) => labelOf(other.text) !== null).length > 1,
            goesOn: /^\p{Ll}/u.test(all[index + 1]?.text ?? '') && !all[index + 1]?.isItem,
          },
          `${passage.about}\n${passage.within ?? ''}`,
        ),
      ),
  ]
    .filter(
      (fact) =>
        isAskable(fact, passage, locale, known) &&
        isWhole(source.slice(fact.place.start, fact.place.end)),
    )
    .map((fact) => ({ fact, rank: rankOf(fact, fact.place.start > endOfSlide) }))
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ fact: { ask, quote, answer, place, count, title, asked } }) => {
      const said = source.slice(place.start, place.end);
      return {
        ask,
        quote,
        ...(ask === 'number' ? { missing: answer } : {}),
        ...(ask === 'name' ? { name: answer } : {}),
        ...(count === undefined ? {} : { count }),
        ...(asked === undefined ? {} : { asked }),
        reference: title === undefined ? said : `${title}: ${said}`,
      };
    });
}

/** Also in a form that `factsOf` has no question for. A list of links and a plan say nothing. */
export function saysSomething(passage: Passage, locale: Locale, known = ''): boolean {
  if (factsOf(passage, locale, known).length > 0) return true;
  if (passage.about.split(' · ').some((title) => ABOUT_COURSE.test(title))) return false;
  return linesOf(passage.text).some(
    ({ text }) =>
      !text.endsWith(':') && countWords(text.replace(/\S*(?:https?:|www\.)\S*/g, '')) >= 4,
  );
}

/** Parts that list what a course holds, and teach nothing of it. */
const ABOUT_COURSE =
  /^\W*(?:agenda|plan (?:zajęć|wykład|kursu)|program (?:zajęć|przedmiotu|kursu)|tematy(?:ka)?$|część [ivx\d]+: .*zakres|zakres (?:materiału|do|tematyczny)|podsumowani[ea] zajęć|mapa myśli|lektur|literatura|bibliografia|[źż]ródł[ao]$|sources$|obowiązkowe|zalecane|dodatkowe$|efekty uczenia|treści programowe|kompetencje społeczne$|umiejętności$|wiedza$|ogłoszenia|zadania (?:z zajęć|do przećwiczenia)|syllabus|sylabus|reading list|bibliography|references|contents?(?: of the course)?$|course (?:plan|content|outline)|mind map|_|\S*_\S*_|krok \d+$|(?:wykład|zajęcia|spotkanie|lekcja|moduł|lecture|class|module)(?: nr)? ?(?:\d+|«[^»]*»|„[^”]*”)?$|po t(?:ych|ej) (?:zajęciach|lekcji)|efekty zajęć|opis zajęć|umi[eę]dzynarodowienie|zespół prowadzący|quiz$|do (?:wyjaśnienia|przemyślenia)$|pytania (?:do|na)|step \d+$|lista$|cele kształcenia|zakładane efekty|metody dydaktyczne|przygotowanie lub udział|polityka wobec|jak prowadzić|jak przygotować się|jak będziemy pracować|o mnie$|skład grupy|blok\s|.*poza klasyfikacją|opis każdego|wytyczne dla|.*poniżej|inspiracje$|[źż]ródła i materiały|przedstawcie|instrukcja|pytanie \d+\/|co mówię|głosowanie|.*(?:harmonogram|zakres do samodzielnego))/iu;
/** The parts of a syllabus, and the made-up numbers of exercises. */
const EXERCISES =
  /^\W*(?:zadanie|ćwiczenie|exercise)(?!\p{L})|sylabus|syllabus|zadania (?:do |\()|- zadania/iu;
/** The amounts of a made-up company are nothing to learn. */
const EXAMPLE =
  /^\W*(?:mapa empatii|(?:źródła wpływu|cele i zadania|zachowania zakupowe online)$|ćwiczenie|uzupełnienie|załącznik|appendix|przykład|example|zadanie|exercise|arkusz ?\d+|sheet ?\d+)(?!\p{L})/iu;
/** What the material says about itself: its slides, its parts, and how far the student is. */
const ABOUT_ITSELF =
  /(?<!\p{L})(?:slajd|slide|zakres materiału|\p{L}{3,}(?:liście|łyście|liśmy|łyśmy)(?!\p{L})|(?:\p{L}+uj|będzi)ecie(?!\p{L})|agend|notat[ek]|główn\p{L} część|(?:zadanie|ćwiczenie) \d|ćwiczenie [«„]|nietknięt|transkrypc|prezentacj\p{L}* (?:zaczyna|omawia|po angielsku|przedstawia)|(?:pierwsz|drug|trzeci|ostatni|zamykając|kolejn)\p{L}* (?:część|połowa) |część \d|(?:wykład|zajęcia|lekcja|szkolenie|kurs) (?:zawiera|otwiera|zaczyna|omawia|obejmuj|kończy)|w (?:tym )?materia(?:le|łach)|materiał (?:nie|mówi|podaje)|dokument zawiera|artykuł (?:zaczyna|kończy|omawia)|strzałk|na rysunku|na wykresie|rozdzia(?:łu|le|ł) |w aplikacji|strona kursu|tekst nie|nie podaj[eą]|bez terminu|zaprasza(?:my|m)|zachęca(?:my|m)|dobry materiał do|nie zwlekaj|uzupełnij|(?:przejdziemy|przechodzimy) (?:do|teraz)|(?:następn|kolejn|czwart|trzeci|drug)\p{L}* (?:zajęciach|lekcj\p{L}+|spotkani\p{L}+)|nie komentujemy|interaktywnie|zacznijcie|omawiamy szczegółowo|w temacie \d|znajdziesz (?:tu|sylabus)|rozdział \d|twój wynik|sylabus|szczegółowo opisuje|kończy ją|instrukcja korzystania|część kursu|diagram|opracowanie własne|przegląd narzędzi|zad\. \d|quiz|login|logging in|zaloguj|hasło do|klik(?:nij|a|amy)|link (?:do|na)|adres e-mail|poradnik zawiera|praktyczne wskazówki|rozgrzewk|ćwiczeniu \p{L}?\d|wynikami|z planu wykład|spotkanie \d|^modele to |(?:^|[^\p{L}])tabel(?:a|i|ę)(?!\p{L})|podano|wybierz: |uprzejmie przypominam|zamieści(?:łem|łam|liśmy)|(?:zobaczy|sprawdzi|przyjrzy|prześledzi|uporządkuje|omówi|zajmie|pozna|dowie)my(?: się)?(?!\p{L}))|[—–-] ok$/iu;
/** "Definicje i różnice", "ich rola": it announces what a lecture says, and does not say it. */
const ANNOUNCED =
  /^(?:(?:ich|jej|jego|główne|podstawowe|the|its|their) )?(?:cele|skutki|nowa informacja|definicj[ae]|różnic[ae]|znaczenie|istota|rola|pojęci[ae]|metodyka|formy|wpływ|omówienie|wprowadzenie|aspekty|przykłady|charakterystyka|cechy|zasady|rodzaje|etapy|zalety|możliwości|korzyści|definitions?|differences?|meaning(?! that)|role|essence|examples|introduction|overview|characteristics)(?!\p{L})(?!.*(?:\d|: ))/iu;
/** A sentence that needs the one before it, or that lost its subject. */
const DEPENDENT =
  /^\W*(?:(?:\p{L}+ )?(?:ta|ten|te|ci|tę|tego|tej|tym|taki|taka|takie|this|these|those|such)|to|tam|wtedy|także|też|również|natomiast|jednak|tylko|dopiero|kto|w każdym (?:z|przypadku|razie)|część (?:pokazuje|mówi|wskazuje)|zgłoś to|ponadto|dlatego|on|ona|ono|oni|one|ich|jego|jej|innych|stąd|hence|teraz|nie|za chwilę|najpierw|niemniej|z kolei|zatem|są|jest|ma|mają|był\p{L}*|i|ale|oraz|it|they|he|she|also|is|are|and|but|however|therefore|osób|któr\p{L}+|\p{L}+(?:ów|ych|ich))(?!\p{L})/iu;
/** "mały rower z …" under its title is a definition, and further down it is half a sentence. */
const HALF =
  /^(?:\p{Ll}\p{L}*(?:ują|ają)|mogą|można|przy|podobn\p{L}*|za|w|z|na|do|od|dla|po|bo|więc|że|aby)(?!\p{L})/u;
/** A link or an address stood here, or the sentence starts in the middle. */
const HOLE =
  /https?:|www\.|\S@\S|\S\/\S+\/\S|\(w: |oraz(?=\p{L})|(?<!\p{L})lub(?=\p{Lu})|\p{L}\.\d|\.\s\p{Ll}{3,}\.$|☺|\s!|!\p{Lu}|\s’\p{L}|\p{L}\.(?:com|pl|org|html)(?!\p{L})|\s,|^\W*[,…]|\(\s*\)|\p{L}któr\p{L}+, |\skt[óo]r\p{L}+, (?:nie|jest|ma)\s|^\.{3}|(?<!\p{L})(?:link$|tutaj|click here)|→|->|^\d{1,2}\s\p{Lu}|:\s*\.$|(?<!\p{L})(?=\p{L}{15})\p{Lu}\p{Ll}{4,}\p{Lu}\p{Ll}{4,}(?!\p{L})/u;

/** The last word asks for another one after it, so the page ended before the sentence. */
const UNFINISHED =
  /(?:[,(–—-]|(?<!\p{L})(?:i|a|w|z|o|u|na|do|od|po|za|ze|we|ku|dla|przez|przy|pod|nad|przed|między|bez|oraz|lub|albo|że|aby|by|się|jest|są|to|który|która|które|natomiast|może|do tego|po to|dlatego|tak|np|m\.in|the|an?|of|for|to|and|or|with|in|on|by|is|are|that|which)\.?)$/iu;

const isWhole = (source: string) => {
  const said = source.trim();
  return (
    said.length <= MAX_REFERENCE &&
    !HOLE.test(said) &&
    !UNFINISHED.test(said) &&
    !/\sprzez \p{Lu}\.\p{Lu}\.$/u.test(said) &&
    isBalanced(said) &&
    said.split(/[„“”"«»]/).length % 2 === 1
  );
};
/** Where the files are, and how a platform works. It teaches nothing of the subject. */
const ABOUT_FILES =
  /(?<!\p{L})(?:w aplikacji(?!\s\p{L}+ej)|blackboard|transkrypcj|zalogow|kliknąć|safe exam browser|inspera|w kursach|plik(?!\p{L}*\scookie))/iu;
/** "Czym różni się", "Podaj przykład": it sets a task and gives no answer. */
const TASK =
  /(?<!\p{L})proszę(?!\p{L})|(?<!\p{L})(?:policz|oblicz)(?!\p{L})|(?<!\p{L})\p{L}+(?:jcie|rzcie|źcie|pcie|szcie|żcie)(?!\p{L})|^(?:rozpisz|opisz|zaznacz|wybierz|dopasuj|wpisz|napisz|przygotuj|jak|kim|komu|kogo|czym|czego|czy|dlaczego|gdzie|ile|jaki\p{L}*|co(?! najmniej)|podaj|ustal|oblicz|wyjaśnij|porównaj|omów|opisz|uzasadnij|zastanów|how|what|why|explain|compare|describe|calculate)\s/iu;
/** A title of a journal with its pages. */
const CITED = /journal of|research \d|\(red\.\)|review of|accepted version|,\s(?:19|20)\d{2},/iu;
const NOTES = /\[(?:notatki|notes)\]/iu;
const SHORT_VALUE = 80;

/** What the speaker says beside a slide comes after the slide too. */
function rankOf({ ask, answer, weight = 0 }: Found, isNote: boolean): number {
  // "Waga: 40%" makes a clearer question than any sentence with a gap.
  const isClear = ask === 'value' && answer.length <= SHORT_VALUE;
  const rank = ASKS.indexOf(isClear ? 'number' : ask) - (isClear ? 0.5 : 0);
  return rank - weight / 100 + (isNote ? ASKS.length : 0);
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
function isAskable(
  { ask, quote, answer }: Found,
  passage: Passage,
  locale: Locale,
  known: string,
): boolean {
  // "… to będzie to zjawisko korzystne" is only praise, and an example stands for any other.
  // "Plan jest jak przepis: …" does not say what is listed.
  if (
    /^(?:to )?będzie to zjawisko/iu.test(answer.trim()) ||
    /· (?:przykład|example|\p{L}+ (?:wersja|version))$/iu.test(quote) ||
    /^\s*(?:\||(?:i|oraz|and)\s)/iu.test(answer) ||
    (ask === 'name' && /\((?:19|20)\d{2}\)|^\p{Ll}+,\s/u.test(quote)) ||
    (ask === 'items' && /\s(?:(?:jest|są) jak|przypomina|is like)\s/iu.test(quote))
  )
    return false;
  if (!hasText(answer)) return false;
  const isSaid = (ask === 'items' && saysWhatIsListed(quote)) || BY_AUTHOR.test(quote);
  // "Istota" of a model that the title names is what the model says.
  const isGist = ask === 'value' && /^istota$/iu.test(quote) && isName(passage.about);
  if (!isSaid && !isGist && !isConcrete(quote, passage, locale)) return false;
  if (TASK.test(quote) || ABOUT_ITSELF.test(`${quote} ${answer}`)) return false;
  if (ABOUT_FILES.test(`${quote} ${answer}`) || CITED.test(`${quote} ${answer}`)) return false;
  const isTerm = ask === 'name' && passage.kind !== 'topic';
  if (
    ask !== 'items' &&
    ask !== 'list' &&
    !isTerm &&
    ANNOUNCED.test((ask === 'name' ? quote : answer).trim())
  )
    return false;
  if (ask === 'list' && ANNOUNCED.test(quote)) return false;
  if (
    GREETING.test(quote) ||
    !NAMED.test(quote) ||
    BARE_TIME.test(quote) ||
    CODE.test(answer.trim())
  )
    return false;
  // The first slide of a lecture repeats the name of the subject, at times without spaces.
  if (squeezed(known).includes(squeezed(quote))) return false;
  // The question about a name does not show the title that is its answer.
  const shown = wordsOf([known, ask === 'name' ? '' : passage.about, quote].join(' '), locale);
  const isNew = (word: Word) => !shown.some((other) => isSameWord(word, other, locale));
  const words = wordsOf(answer, locale).filter(isTelling);
  // A half of "12.05.2020" in the title is a hint too good.
  const isWholeNew = ask === 'number' || (ask === 'name' && !isTerm);
  if (isWholeNew) return words.every(isNew);
  return words.some(isNew);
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

/** The answer is one cell, and not the row with all that the question does not ask for. */
function cellIn(row: Line, value: string): Omit<Span, 'text'> {
  const at = row.text.lastIndexOf(value);
  return at < 0 ? row : { start: row.start + at, end: row.start + at + value.length };
}

/** The plan of a day. */
const HOUR_ONLY = /^\d{1,2}:\d{2}/;

function factsOfRow(place: Line, cells: readonly Cell[]): readonly Found[] {
  const key = cells.find(({ value }) => /\p{L}{2}/u.test(value));
  if (key === undefined || key.value.length > MAX_LABEL || /^grupa \d/i.test(key.value)) return [];
  if (
    key.name === null
      ? HOUR_ONLY.test(cells[0]?.value ?? '')
      : /^(?:godziny|hours?)$/i.test(cells[0]?.name ?? '')
  )
    return [];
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
    place: cellIn(place, value),
  }));
}

// --- A text with a colon and the lines below it

type IsTitle = (words: string) => boolean;

const saysWhatIsListed = (lead: string) => hasVerb(lead) && countWords(lead) >= 3;

function factsOfLeads(text: string, lines: readonly Line[], isTitle: IsTitle): readonly Found[] {
  return lines.flatMap((line, index) => {
    if (!isLead(line)) return [];
    const items = itemsBelow(lines, index);
    const last = items.at(-1);
    const lead = sentencesOf(text, line).at(-1);
    if (last === undefined || lead === undefined || lead.text.length > MAX_QUOTE) return [];
    const quote = lead.text.replace(/:$/, '');
    // "Do limitu nie wlicza się:" under the same title is a sentence, and says what is listed.
    if (isTitle(quote) && !saysWhatIsListed(quote))
      return isCutShort(items) || !isRealList(items) ? [] : listOf(items);
    if (EMPTY_LABEL.test(quote) || POINTING.test(quote)) return [];
    if (/^(?:jeśli|jeżeli|gdy|if|when|zadania|większość|most)\s|\sujęciu$/iu.test(quote)) return [];
    if (isCutShort(items) || !isRealList(items)) return [];
    const answer = items.map((item) => item.text).join('\n');
    const place = { start: lead.start, end: last.end };
    if (DEPENDENT.test(quote) || !/^\W*[\p{Lu}\d]/u.test(quote)) return [];
    // "UCIEKNIJ, UKRYJ SIĘ" already names the points.
    const starts = items.map(({ text }) => squeezed(text.split(/\s[–—-]\s|:/)[0] ?? ''));
    if (starts.some((start) => start.length > 3 && squeezed(quote).includes(start))) return [];
    const isCountable = items.every((item) => !/,\s/.test(item.text));
    return [
      {
        ask: 'items',
        quote: readable(quote),
        answer,
        place,
        ...(isCountable ? { count: items.length } : {}),
      },
    ];
  });
}

/** Lines without a bullet or a mark at the end are the boxes of a diagram. */
const isRealList = (items: readonly Line[]) =>
  items.length <= MAX_ITEMS &&
  items.length > 1 &&
  items.every(
    ({ text }) =>
      saysMuch(text) && !EMPTY_END.test(text) && !/\?|:$/.test(text) && !HOLE.test(text),
  ) &&
  // A point that starts in another way than the rest is a half of the one before it.
  new Set(items.map(({ text }) => /^\P{L}*\p{Ll}/u.test(text))).size === 1 &&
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
    if (isClosedBy(items)) break;
    items.push(line);
  }
  return items;
}

const MAX_ITEMS = 15;

/** "a, b, c." is over, and the next point is about something else. */
const isClosedBy = (items: readonly Line[]) =>
  items.length > 1 &&
  /\.$/.test(items.at(-1)?.text ?? '') &&
  items.slice(0, -1).every(({ text }) => /[,;]$/.test(text));

/** The items under a colon that only repeats the title, so the question shows the first of them. */
function listOf(items: readonly Line[]): readonly Found[] {
  const [first, ...others] = items;
  const last = others.at(-1);
  if (
    first === undefined ||
    last === undefined ||
    !isFirstOfList(first.text) ||
    countWords(first.text) > MAX_POINT
  )
    return [];
  if (items.length < 3 || items.length > MAX_ITEMS || first.text.length > MAX_QUOTE) return [];
  // "szkolenia, wydarzenia" after "wydarzenia" are the boxes of two slides.
  const isRepeated = ({ text }: Line) =>
    items.some((other) => other.text.includes(`, ${text.replace(/\W+$/, '')}`));
  if (items.some(isRepeated)) return [];
  // Notes in the boxes of a map: "twórcy, polecenia", "prośba o opinię, UGC".
  if (items.filter(({ text }) => /[\p{L}\d],\s\p{L}/u.test(text)).length > 1) return [];
  const answer = others.map(({ text }) => text).join('\n');
  if (isGrid(answer)) return [];
  const place = { start: first.start, end: last.end };
  return [{ ask: 'list', quote: readable(first.text), answer, place, count: others.length }];
}

/** A slide that holds nothing but points. Its title says what they are. */
function factsOfTitledList(lines: readonly Line[], { about }: Passage): readonly Found[] {
  const isPoint = ({ text, isItem }: Line) =>
    isItem && countWords(text) <= MAX_POINT && !hasVerb(text) && !/[:=]/.test(text);
  if (!lines.every(isPoint) || !isRealList(lines) || !isName(about)) return [];
  return listOf(lines);
}
const MAX_POINT = 12;
/** The parts of a lecture, or a sentence that only looks like a list. */
const isFirstOfList = (text: string) =>
  !/^\W*(?:przypadek|przegląd|zdjęcie|zastosowani\p{L}*|jako|case)\s|\s(?:przez|by)\s/iu.test(text);

/** "Etapy: szukanie grupy, odrzucanie innych, izolacja." with the first word as the title. */
/** "przycisk, który włącza alarm" is one item. */
const CLAUSE_OF_ITEM = /,\s(?:\p{L}{1,5}\s)?(?:któr\p{L}+|which|that)\s[^,]*(?=,|\.?$)/giu;
function listIn(sentence: Span, bare: string): readonly Found[] {
  const { text } = sentence;
  const main = bare.replace(CLAUSE_OF_ITEM, (clause) => ' '.repeat(clause.length));
  if (hasVerb(main) || /[:–—=]/.test(main)) return [];
  const commas = [...main.matchAll(/,\s/g)].map(({ index }) => index);
  const parts = main.split(/,\s/);
  if (parts.length < 3 || parts.length > MAX_ITEMS) return [];
  const isItem = (part: string) => !NO_ITEM.test(part) && countWords(part) <= MAX_ITEM_WORDS;
  if (!parts.every((part) => isItem(part) && /\p{L}{3}/u.test(part))) return [];
  // "działania w sferze jazdy, naprawy" is one long name, and not two.
  const [first = 0, ...others] = parts.map(countWords);
  if (first > 4 && first >= 1.6 * Math.max(...others)) return [];
  const at = commas[0] ?? 0;
  // "kosmetyki, moda, dom" does not say what they are.
  if (parts.length === 3 && first === 1 && !hasText(main.slice(0, at).trim().split(' ')[1] ?? ''))
    return [];
  if (!isFirstOfList(main.slice(0, at)) || countWords(text.slice(0, at)) > MAX_HEAD) return [];
  if (parts.some((part) => /^\s*(?:nie|not)\s/iu.test(part))) return [];
  // Reports with their years.
  if (/\((?:19|20)\d{2}\)/.test(text)) return [];
  // Names of authors.
  if (
    parts.every((part) => /^\s*(?:(?:i|and)\s)?\p{Lu}/u.test(part)) &&
    parts.some((part) => /^\s*\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+/u.test(part))
  )
    return [];
  return [
    {
      ask: 'list',
      quote: readable(text.slice(0, at)),
      answer: text.slice(at + 1),
      place: sentence,
    },
  ];
}

const MAX_NAME = 7;
/** A title that names a thing. A sentence, the name of a file and "Wnioski" do not. */
const isName = (title: string) =>
  countWords(title) >= 1 &&
  countWords(title) <= MAX_NAME &&
  /^\W*\p{L}/u.test(title) &&
  !/[?!:…_]|\.\p{L}{2,4}$|\d{2}\.\d{2}/u.test(title) &&
  !hasVerb(title) &&
  !CIRCUMSTANCE.test(title) &&
  !/^\W*\p{L}{2,}[^ś]ć\s/u.test(title) &&
  !NAMELESS.test(title) &&
  !/(?:19|20)\d{2}|^\p{Lu}\s\p{Lu}/u.test(title);
/** They say what kind of a text follows. */
const NAMELESS =
  /^\W*(?:.*obserwacj\p{L}*|częstotliwość .*|wartości i .*|t(?:a|en|o) sam\p{L}* .*|the same .*|(?:nie)?właściwie|(?:każd\p{L}+|every|gdzie|jak|kiedy|co|where|how|when) .*|typy .*|types of .*|lepiej|gorzej|źle|dobrze|better|worse|kryteri\p{L}*.*|porównani\p{L}* .*|oznaczenia .*|wnios\p{L}*|wynik\p{L}*|interpretacj\p{L}*|ciekawostk\p{L}*|uwag\p{L}*|podsumowani\p{L}*|przykład\p{L}*|kontekst|istota|definicj\p{L}*|teza|dane.*|zastosowani\p{L}*.*|zalet\p{L}*|wzrost|spadek|wyjąt\p{L}*|exceptions?|wad[ay]|odpowied\p{L}*.*|dowod\p{L}*.*|dominując\p{L}* .*|randomizowan\p{L}* .*|doświadczeni\p{L}* biznesow\p{L}*|wartości marki|now\p{L}+ narzędzi\p{L}*.*|ćwiczenia|wykład|konwersatorium|zarząd|prac\p{L}* w (?:parach|grupach)|język i .*|cel\p{L}*|opis|wstęp|wprowadzenie|pytani\p{L}*|krok|etap|zadani\p{L}*|cytat|refleksja|forma|temat|slajd|slide|conclusions?|results?|note|summary|examples?|context|definitions?|aims?|introduction|questions?|step|task|quote|zastrzeżeni\p{L}*|nowa rola|do dyskusji|rozwiązani\p{L}*|co z tego wynika|dlaczego.*|pytanie.*|kontakt|obserwacje|aspiracje|bariera|motywacja|fakt|rezultat|korzyść|potencjalny problem|ćwiczeni\p{L}*(?: nr)?)(?:\s\d+)?\W*$/iu;

/** "Kowalski (2003)" under "Definicje roweru": what this author says. */
const DEFINITIONS = /definicj|definition/iu;
const BY_AUTHOR = /^\p{Lu}[\p{L}\s,.&-]{2,60} \((?:19|20)\d{2}\)$/u;
function factsOfAuthor(
  text: string,
  lines: readonly Line[],
  { about, within }: Passage,
): readonly Found[] {
  const [line] = lines;
  if (
    line === undefined ||
    lines.length > 1 ||
    !DEFINITIONS.test(within ?? '') ||
    !BY_AUTHOR.test(about)
  )
    return [];
  const [sentence] = sentencesOf(text, line);
  if (sentence === undefined || countWords(sentence.text) < MIN_DESCRIPTION) return [];
  if (/^[„"“]|:$/u.test(sentence.text) || DEPENDENT.test(sentence.text)) return [];
  return [{ ask: 'value', quote: about, answer: sentence.text, place: sentence, title: about }];
}

/** A short text that says what its title names, without the title. The student names it. */
function factsOfDescription(
  text: string,
  lines: readonly Line[],
  { about, kind, within }: Passage,
  locale: Locale,
): readonly Found[] {
  // "Halo Effect | Thorndike, 1920" is the title once more, and "Pytanie: kogo?" is no part of it.
  const told = lines.filter((one) => !CREDIT.test(one.text));
  const [line] = told;
  if (line === undefined || isRow(line)) return [];
  // An entry of the glossary is a name whatever it looks like.
  if (kind === 'topic' && !isName(about)) return [];
  if (kind === 'topic' && told.length > 1) return [];
  const [sentence] = sentencesOf(text, line);
  if (sentence === undefined) return [];
  // "oparte na słowie: wykład, opowiadanie": the examples are in the reference alone.
  const said = /^\p{Ll}[^:]*(?=:\s\p{Ll})/u.exec(sentence.text)?.[0] ?? sentence.text;
  if (said.length > MAX_DESCRIPTION) return [];
  const bare = withoutBrackets(said);
  if (/[?:]$/.test(said) || labelOf(said) !== null || NOTHING.test(said)) return [];
  if (kind === 'topic') {
    const main = bare.replace(/,\s(?:co|kto|jak|dlaczego|czego|gdzie|kiedy|któr\p{L}+)\s.*$/iu, '');
    const isKnownByName =
      PHENOMENON.test(about) ||
      (QUALITY.test(about) && countWords(about) < 3 && !ADVICE.test(main));
    // A whole sentence says something about its title, and is no description of it.
    const isAction = /^\p{Ll}/u.test(said) && DOES.test(said);
    if (hasVerb(main) && !isAction && !isKnownByName) return [];
    if (/(?<!\p{L})np\.|^narzędzia jak/iu.test(said)) return [];
    if (!PHENOMENON.test(about) && (/[–—]/.test(said) || !/^\P{L}*\p{Lu}/u.test(about))) return [];
    if (/^(?:["„“«(]|\W*\d)/u.test(said)) return [];
    if (DEPENDENT.test(said) || HALF.test(said) || POINTING.test(said) || PRONOUN.test(bare))
      return [];
    if (
      !LINKED.test(said) ||
      isGrid(said) ||
      /•|^(?:zadania|podstawowe|każd\p{L}+|every|świetny|dobry|ważny|pytania|za mał\p{L}+|\p{L}+ nie)\s|\(\p{L}+ing\)$|\(\p{L}+ marketing\)/iu.test(
        said,
      ) ||
      // Two or more people.
      /^\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+(?:, \p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+)+\W*$/u.test(said)
    )
      return [];
    // Without a part to look in, only a longer description says enough.
    if (within === undefined && countWords(said) < 7) return [];
    const list = listIn(sentence, bare);
    if (list.length > 0) return list;
    // "Wiek (styl), płeć, dochody" are the parts of it, and no description.
    if (bare.split(/,\s/).length > 2 && !hasVerb(bare)) return [];
    if (!isFirstOfList(said.split(',')[0] ?? '') || /^brak\s/u.test(said)) return [];
  }
  if (
    countWords(said) <
      (kind === 'topic' ? MIN_DESCRIPTION - (PHENOMENON.test(about) ? 1 : 0) : MIN_DEFINITION) ||
    /^np\.|[–—]\s?\d/i.test(said)
  )
    return [];
  const names = wordsOf(about, locale).filter(isTelling);
  if (POINTING.test(bare) || /^(?:it|they|this|ono|oni|one|pytania)[\s,]/iu.test(said)) return [];
  const own = wordsOf(said, locale);
  const shown = names.filter((name) =>
    own.some((word) => isSameWord(word, name, locale) || isEcho(word, name)),
  );
  // "Cena" in what the glossary says of "cena równowagi" leaves the other word to find.
  if (shown.length > 0 && (kind === 'topic' || shown.length === names.length)) return [];
  return [{ ask: 'name', quote: readable(said), answer: about, place: sentence, title: about }];
}
/** "Coordination" for "koordynacja". */
const soundOf = ({ spellings: [word] }: Word) =>
  fold(word).replace(/c/g, 'k').replace(/(.)\1/g, '$1').slice(0, 5);
const isEcho = (one: Word, other: Word) =>
  soundOf(one).length === 5 && soundOf(one) === soundOf(other);
/** Words that belong together, not the boxes of a diagram in a row. */
const LINKED =
  /[,;–—]|\s(?:i|oraz|lub|albo|z|w|na|do|od|o|dla|przez|bez|po|przed|ze|za|and|or|of|for|with|to|by|in|on|from)\s/iu;
const CREDIT =
  /^[^|]{3,60} \| [^|]{3,60}, (?:19|20)\d{2}$|^\p{Lu}[^.:|]{2,60} \((?:19|20)\d{2}\)$|^(?:pytanie|question): [^?]+\?$/iu;
/** "Trwałość" and "Brak hamulców": what it is called is the point here too. */
const ADVICE =
  /(?<!\p{L})(?:powin\p{L}+|ma być|mają być|warto|należy|trzeba|should|must)(?!\p{L})/iu;
const QUALITY = /^brak\s|\p{L}{3}(?:ość|izm|yzm)(?!\p{L})/iu;
const MAX_DESCRIPTION = 270;
const MIN_DESCRIPTION = 5;
const MIN_DEFINITION = 3;
/** What it is called is the point, also when a whole sentence says what happens. */
const PHENOMENON =
  /^[\W\d]*(?:efekt|zasada|teoria|prawo|heurystyka|zjawisko|błąd|paradoks|reguła|syndrom|hipoteza|effect|principle|theory|law|paradox|rule)\s/iu;

/** The cells of a table without its rows: "easy hard easy easy hard". */
function isGrid(text: string): boolean {
  const words = fold(text).match(/\p{L}{3,}/gu) ?? [];
  return words.length >= 8 && new Set(words).size < words.length * 0.6;
}

// --- A line of prose

const MAX_LABEL = 80;
/** They say what kind of a text follows, not what it is about. */
const EMPTY_LABEL =
  /^(?:(?:główna |ważna |main )?(?:porównanie .*|przykład .*|ćwiczenie \d+|data wpisu|elementy \p{L}+|pamiętaj|zapamiętaj|podsumowanie|ćwiczenie|zadanie|krok \d+|wypełnij.*|remember|summary|exercise|step \d+|puenta|punchline|uwaga|definicja|przykład|przykłady|teza|zasada|opis|wniosek|treść|[źż]ródło|cytat|czas|wynik|score|na podstawie|based on|[źż]ródła?.*|fakty do.*|ciekawostka|zwróćcie uwagę|czyli|prośba|zasady|kontekst|cel|autor.*|author.*|w szczególności|w tym|e-?mail|telefon|grupa \d+|quote|source|note|definition|example|thesis|principle|description|pytanie|question|np\.?))$/iu;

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
  title: string,
): readonly Found[] {
  const sentences = sentencesOf(text, line);
  return sentences.flatMap((sentence, index) => {
    const label = labelOf(sentence.text === '' ? '' : text.slice(sentence.start, sentence.end));
    const said =
      label === null ? sentence : spanOf(text, sentence.start + label.length, sentence.end);
    const isLast = index === sentences.length - 1;
    return [
      ...(label === null ? [] : factsOfEntry(text, sentences.slice(index), label, isTitle, kind)),
      ...factsOfSentence(said, { ...kind, goesOn: kind.goesOn && isLast }, title),
    ];
  });
}

/** "Waga: 40%." The answer goes on up to the next label, or to a place that lost its link. */
function factsOfEntry(
  text: string,
  [first, ...others]: readonly Span[],
  label: Label,
  isTitle: IsTitle,
  { isOneOfEntries }: KindOfText,
): readonly Found[] {
  if (first === undefined) return [];
  const start = first.start + label.length;
  const isHeading = labelOf(text.slice(start, first.end)) !== null;
  const end = others.findIndex(
    (one) =>
      (!isHeading && labelOf(one.text) !== null) || HOLE.test(one.text) || /^\d/.test(one.text),
  );
  const more = end < 0 ? others : others.slice(0, end);
  // What comes after the first sentence is often about something else.
  // A semicolon only pauses: "relacje z marką; dystrybucja treści."
  const last = saysMuch(text.slice(start, first.end)) ? 0 : 1;
  const parts = [first, ...more];
  const over = parts.findIndex(({ text: part }, index) => index >= last && !part.endsWith(';'));
  const to = (parts[over < 0 ? parts.length - 1 : over] ?? first).end;
  const quote = readable(withoutMarkup(label.text));
  const answer = withoutMarkup(text.slice(start, to)).trim();
  // "Dzwonek: urządzenie, które ostrzega pieszych" under a title with the word: which name is it?
  const [definition = ''] = answer.split(/;\s|\.(?:\s|$)|\s[–—]\s/);
  if (
    isTitle(quote) &&
    !label.isDash &&
    /^\p{Lu}/u.test(quote) &&
    countWords(quote) <= 3 &&
    isName(quote) &&
    !isVague(quote) &&
    !EMPTY_LABEL.test(quote) &&
    /^\p{Ll}/u.test(definition) &&
    !/[:?]/.test(definition) &&
    countWords(definition) >= MIN_DESCRIPTION + 1 &&
    definition.length <= MAX_DESCRIPTION
  )
    return [
      { ask: 'name', quote: definition, answer: quote, place: { start: first.start, end: to } },
    ];
  if (EMPTY_LABEL.test(quote) || isTitle(quote) || !saysMuch(answer) || /[?:]$/.test(answer)) {
    return [];
  }
  const asked = /^(?:czym jest|co to jest|what is) (\p{L}[^,]*)$/iu.exec(quote)?.[1];
  if (asked !== undefined && countWords(answer) >= MIN_DESCRIPTION) {
    if (/^\p{Lu}/u.test(definition) && definition.length <= MAX_DESCRIPTION)
      return [
        { ask: 'name', quote: definition, answer: asked, place: { start: first.start, end: to } },
      ];
  }
  // "w praktyce", "popyt, podaż i cena": what is below has no name of its own.
  if (DEPENDENT.test(quote) || CIRCUMSTANCE.test(quote) || NO_LABEL.test(quote)) return [];
  // "Place of return" is a name.
  if (hasVerb(quote) && !/\sof\s\p{L}+$/u.test(quote))
    return listAfter(quote, answer, { start: first.start, end: first.end });
  if (PRONOUN.test(quote) || / · |%\s\p{L}+\s\d+%/u.test(answer)) return [];
  if (
    !isWhole(quote) ||
    isVague(quote) ||
    TWO_LABELS.test(quote) ||
    leansOnLabel(quote, answer) ||
    SOURCE.test(quote) ||
    isAuthor(quote, answer)
  )
    return [];
  if (/^\p{Ll}/u.test(quote) && (countWords(quote) > 2 || /,|\s(?:i|oraz|and)\s/.test(quote)))
    return [];
  // "Klub prosi o kask – to ważne" is a sentence, and not an entry.
  if (askOfLabel(quote) === 'items' || AUTHOR.test(answer)) return [];
  // Only what somebody said, only a number, and a label under the label.
  if (
    /^[„«“"]|^\d+(?:[.,]\d+)?\s?%[\s.;]*(?:\p{L}+\s?){0,2}[.;]?$|^\p{L}+: /u.test(answer) ||
    /≠/.test(quote)
  )
    return [];
  // Shares of three things: the label does not ask for numbers.
  if ((answer.match(/\d\s?%/g)?.length ?? 0) > 2) return [];
  // "Dwa listy: jeden z miasta, drugi ze wsi"
  if (
    COUNTED.test(quote) &&
    /(?<!\p{L})(?:jed(?:en|na|no)|one)\s.*(?:drug|other|second)/iu.test(answer)
  )
    return [];
  // Hours and rooms of the classes.
  if (/^termin/iu.test(quote) && /(?<!\p{L})(?:sala|room)\s/iu.test(answer)) return [];
  // "kasa: gość" is a note in a box.
  if (/^\p{Ll}/u.test(quote) && countWords(answer) < 4) return [];
  if (/^wydawnictwo|(?:eksperci|konsumenci|experts) \d/iu.test(answer)) return [];
  if (/(?<!\p{L})przyszłość\s/iu.test(answer) && !hasVerb(answer)) return [];
  if (/^\p{L}+\s\p{L}+[.;]?$/u.test(answer) && COUNTED.test(answer)) return [];
  if (fold(answer).startsWith(fold(quote))) return [];
  const isEntry = isOneOfEntries && !label.isDash && countWords(answer) >= 2;
  if (!(isEntry || saysValue(answer)) || EMPTY_END.test(answer) || /!$/.test(answer)) return [];
  // "Klub – nowe rowery" is a line of a diagram.
  if (label.isDash && (countWords(answer) < 3 || /^\p{Ll}/u.test(quote))) return [];
  // "Ucieczka – jeśli możesz, uciekaj" is a sentence with a pause.
  if (
    label.isDash &&
    !/^\p{Lu}{4,}(?: \p{Lu}+)*$/u.test(quote) &&
    (hasVerb(answer) || GOES_ON.test(answer) || /\s[–—]\s/.test(answer))
  )
    return [];
  return [{ ask: 'value', quote, answer, place: { start: first.start, end: to } }];
}

/** "3 oceny", "23% dzieci", "Badanie 1", "Najszybciej", "← wyniki": they do not name what follows. */
/** "Klub naprawia trzy rzeczy: hamulce, opony i lampki." A sentence leads to its list. */
function listAfter(lead: string, said: string, place: Omit<Span, 'text'>): readonly Found[] {
  const kind = { isItem: false, isOneOfEntries: false, goesOn: false };
  // "Rower to jeden z pojazdów: …" is over before the list, and "większość powodów" is of what?
  // "Kanały Gdzie spotyka markę": the head of a table and what it means.
  if (/\p{Ll} (?:Gdzie|Co|Jak|Kto|Kiedy) /u.test(lead)) return [];
  if (/\sto jed(?:no|en|na) z\s|^większość\s/iu.test(lead)) return [];
  if (!standsAlone(`${lead}.`, withoutBrackets(lead), kind)) return [];
  const [answer = ''] = said.split(/(?<=\.)\s/);
  const bare = withoutBrackets(answer).replace(/\.$/, '');
  const parts = bare.split(/,\s|\s(?:i|oraz|lub|and|or)\s/);
  const isItem = (part: string) =>
    !NO_ITEM.test(part) &&
    !/^(?:z|wraz|with|from)\s/iu.test(part) &&
    countWords(part) <= MAX_ITEM_WORDS;
  if (parts.length < 3 || !parts.every(isItem) || hasVerb(bare) || /[:–—]/.test(bare)) return [];
  return [{ ask: 'items', quote: lead, answer, place }];
}
/** "Podstawa Dane statystyczne": a column and a row in one. */
const TWO_LABELS = /^\p{Lu}\p{Ll}+a \p{Lu}\p{Ll}+ \p{Ll}+$|^\p{Lu}\p{Ll}+ \p{Lu}\p{Ll}+ (?:w|in) /u;
/** They do not say what to look for. */
const isVague = (label: string) =>
  /^(?:dat[ay]|dates?|działani[ea].*|zastosowani\p{L}*|macierz|(?:kluczowa|główna) myśl.*|(?:\p{L}+ )?wątki|problem|model|populacja.*|aplikacje|zadania.*|etapy|.* jako norma|zakres|scope|najważniejsz.*|\p{L}+ kategorie|naturalność|keyword research|kombinacje|konsekwencj[ae]|consequences?|odpowiedzialność|przykładow.*|interpretacj.*|wideografia|komunikat|message|kontekst .*|context .*|fundament .*|(?:\p{L}+ )?wniosek(?: .*)?|sklep .*|\p{L}+ i \p{L}+|typy|types|interpretacj[ae]|interpretation|koncepcje|concepts|rutyna|online|offline|(?:nie)?aktywni|przygotowanie|preparation)$/iu.test(
    label,
  );
/** "Publikowane przez Radę", "jego potrzeb" and "Nauka i praca: nauka i praca" need the label to read. */
function leansOnLabel(label: string, answer: string): boolean {
  if (/^(?:jego|jej|ich|its|their)\s|^\p{L}+(?:ne|na|ny)\sprzez\s/iu.test(answer)) return true;
  const wordsIn = (text: string): readonly string[] => fold(text).match(/\p{L}{4,}/gu) ?? [];
  const [own, said] = [wordsIn(label), wordsIn(answer)];
  const isNew = (word: string) => !own.includes(word);
  return (
    own.length > 1 && own.every((word) => said.includes(word)) && said.filter(isNew).length < 4
  );
}
/** Who asked whom and when, a few names in a row, or a count of what follows. */
const SOURCE =
  /(?:19|20)\d{2}|\d\s?[-–]\s?\d+ lat|^(?:dane|data from)\s|=|,|\s\d+$|^«.*»$|^(?:efekt uczenia|sdg|zeznanie|wspóln\p{L}+|wybucha|wiele)\s|^\p{L}+[aiyeąu]ć\s|(?:[aiy]li|ano|ono)$|^kluczowy fakt$|^dwie strony$|ogłoszenia/iu;
/** "Jan Kowalski: elementy oferty" names somebody, and does not say what about them. */
const isAuthor = (label: string, answer: string) =>
  /^\p{Lu}\p{L}+, \p{Lu}/u.test(label) ||
  (/^(?:\p{Lu}\p{Ll}+\s){1,3}\p{Lu}\p{Ll}+$/u.test(label) &&
    countWords(answer) < 6 &&
    !/\.$/.test(answer));
const NO_LABEL =
  /^(?:\W*[^\p{L}\d«"„“(\W]|[^\p{L}\p{N}«"„“(]|\d+(?:[.,]\d+)?\s?%|\d+\s\p{Ll}|(?:badanie|przykład|grupa|study)\s\d|naj\p{L}+ej(?!\p{L})|szczegóły)|\(\d+\)$/iu;
const GOES_ON =
  /^(?:zwłaszcza|a|ale|lecz|czyli|oraz|i|jeśli|jeżeli|gdy|to|and|but|if|especially)\s/iu;

/** "Dojrzałość: dwie strony" announces what comes next. */
const COUNTED = /^(?:dwa|dwie|trzy|cztery|pięć|sześć|kilka|two|three|four|five|six|several)\s/iu;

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
  /(?<!(?:prawo|chce|chcą|wymaga|wymagają|ważne|istotne|prosi|proszę|sprawia|sprawi|tak|potrzeba|trzeba|zależy|dba|dbają|oczekuje|zaleca|mimo|powoduje|poproszon[yaei]|pamiętać|zadbać|uważać|dbać|prosić|chcieć))(?:,\s(?:aby|żeby|by|po to,? (?:aby|by|żeby))(?!\s(?:następnie|potem|później))|,?\s(?:w celu|in order to|so that))\s/iu;
const EXCEPTION = /,?\s(?:chyba,? że|z wyjątkiem|z wyłączeniem|except(?: for)?|unless)\s/iu;

/** "Rower miejski jest cięższy niż szosowy." */
const COMPARISON =
  /(?<=(?:szy|sza|sze|si|ziej|cej|niej|lepiej|gorzej|er|more|less)(?:\s\p{L}+){0,3})\s(?:niż|than)\s(?!\d)/iu;

const CLAUSES: readonly Finder[] = [
  number,
  cutBefore('condition', CONDITION),
  cutBefore('exception', EXCEPTION),
  cutBefore('reason', REASON),
  cutBefore('purpose', PURPOSE),
  cutBefore('comparison', COMPARISON),
  opening(
    'outcome',
    /^(?:jeśli|jeżeli|gdy|o ile|w przypadku|w przypadkach|if|when|in case of)\s/iu,
  ),
  opening('requirement', /^(?:aby|żeby|by|w celu|in order to)\s/iu),
];

interface KindOfText {
  /** A point of a list is whole without a full stop. */
  readonly isItem: boolean;
  /** Other lines have a label too, so a colon is no accident. */
  readonly isOneOfEntries: boolean;
  /** The next line starts in the middle of a sentence. */
  readonly goesOn: boolean;
}

function factsOfSentence(sentence: Span, kind: KindOfText, title: string): readonly Found[] {
  const bare = withoutBrackets(sentence.text);
  if (!standsAlone(sentence.text, bare, kind))
    return [
      ...listInSentence(sentence, bare),
      ...amountUnder(title, sentence, bare),
      ...whatFollows(sentence, bare),
    ];
  return [
    ...[...CLAUSES, definition, series].flatMap((find) => find(sentence, bare)),
    ...object(sentence, bare, title),
    ...whatFollows(sentence, bare),
  ];
}

/**
 * True for a sentence that a student understands without the page: it starts and ends, has a verb and
 * a subject, and points at nothing outside. What does not show all of it is not asked about.
 */
const MIN_LONG_LIST = 4;
/** "W wyposażeniu pompka, klucze, łatki i olej." has no verb, and is long enough to be a list. */
function listInSentence(sentence: Span, bare: string): readonly Found[] {
  const { text } = sentence;
  if (!/^\p{Lu}.*\.$/su.test(text) || bare.split(/,\s/).length < MIN_LONG_LIST) return [];
  if (DEPENDENT.test(text) || PRONOUN.test(bare) || POINTING.test(bare)) return [];
  return listIn(sentence, bare);
}

const MAX_AMOUNT_LINE = 170;
/**
 * "Kopie przechowuje 5 lat od końca roku." under "Obowiązki kartowicza": the title says who, and the
 * unit says what the number is.
 */
function amountUnder(titles: string, sentence: Span, bare: string): readonly Found[] {
  const { text } = sentence;
  const [title = ''] = titles.split('\n');
  // A long row of cases, or the cells of a table.
  if (
    text.length > MAX_AMOUNT_LINE ||
    /\s(?:Max|Min)\./.test(text) ||
    /przykład|example/iu.test(title)
  )
    return [];
  if (!/^\p{Lu}.*[.;]$/su.test(text) || /\p{L}\.$/u.test(text.slice(-3, -1))) return [];
  if (/[?:]/.test(text) || DEPENDENT.test(text) || POINTING.test(bare) || PRONOUN.test(bare))
    return [];
  if (GLUED.test(bare) || isRunOn(bare) || !isReadable(text) || NOTHING.test(text)) return [];
  if (!isName(title) || (title.match(/\p{L}{4,}/gu)?.length ?? 0) < 2 || countWords(bare) < 6)
    return [];
  return number(sentence, bare).filter(({ weight = 0 }) => weight > 0);
}

function standsAlone(text: string, bare: string, { goesOn }: KindOfText): boolean {
  if (/[?:]["”»)]?$/.test(text) || NOTHING.test(text) || /^\d+[–-]\d+\s[–—-]\s/.test(text))
    return false;
  if (/\s\p{Lu}\.\p{Lu}\.$/u.test(text)) return false;
  if (/\s(?:wyd|red|(?!\p{Script=Greek})\p{L})\.$/u.test(text)) return false;
  if (!/^["„“«]?(?!\d+[.)]\d*\.?\s)[\p{Lu}\d]/u.test(text)) return false;
  if (!/[.!;]["”»)]*$/.test(text) && (goesOn || UNFINISHED.test(text))) return false;
  if (DEPENDENT.test(text) || POINTING.test(bare) || PRONOUN.test(bare)) return false;
  const main = bare.replace(RELATIVE, ' ');
  if (/^\d{4}\s\p{L}/u.test(text) || /^\p{Lu}\p{Ll}+ing\s/u.test(text)) return false;
  if (GLUED.test(bare) || isRunOn(bare) || !isReadable(text) || !hasVerb(main)) return false;
  return hasSubject(main);
}

/** "…, które ukończyły 60 lat" has a verb that is not the one of the sentence. */
const RELATIVE = /,\s(?:\p{L}{1,5}\s)?(?:któr\p{L}+|which|who|whose)\s[^,]*(?:,|$)/giu;

/** Two sentences without a mark between them: "projekt będzie gotowy osoba nieobecna otrzyma". */
function isRunOn(bare: string): boolean {
  const verbs = new RegExp(VERB_PL.source, 'giu');
  return bare
    .split(
      /[,;:–—()"„”«»]|\s(?:i|oraz|lub|albo|a|ale|niż|czy|jak|że|więc|to|aby|gdy|jeśli|jeżeli|bo|co)\s/iu,
    )
    .some((part) => {
      const at = [...part.matchAll(verbs)].map(({ index }) => index);
      const [first, second] = [at[0], at.at(-1)];
      return at.length > 1 && countWords(part.slice(first, second)) > 3;
    });
}

/** What it stands for is in another sentence. */
const PRONOUN =
  /(?<!\p{L})(?:go|ją|mu|jemu|niego|niej|nią|nim|nich|nimi|im|je|tutaj|tu|poniżej|powyżej|powyższ\p{L}+|poniższ\p{L}+|below|above|him|her|them)(?!\p{L})/iu;
/** A heading and the sentence after it, without a mark between them. */
const GLUED =
  /(?<=[\p{Ll}\d]\s)(?:Każd\p{L}+|\p{Lu}\p{Ll}+(?:anie|enie)|Wszystkie|To|Nie|W|Na|Dla|Jest|Są|Jak|Co|Czy|Po|Przy|The|This|It|(?:\p{Lu}\p{Ll}{1,3}|\p{Lu}\p{Ll}*[^iyąęm\s]) (?:to|jest|są|powiedział\p{L}?|musi|muszą|może|mogą|is|are))\s/u;

/** "Omawia podstawę prawną": who does it, says the sentence before. */
const DOES =
  /^(?:nie )?(?:ma|mają|jest|są|był\p{L}*|będzie|będą|może|mogą|musi|muszą|daje|dają|działa|trwa|dba|chroni|robi|służy|dotyczy|tworzy|łączy|liczy|uczy|\p{L}{2,}(?:uje|ują|aje|ają|eje|eją|ywa|iwa|awia|iera|ędza|adza|ada|aga|ega|ala|ala|nia|cza|ści|nosi|dzi|sta|śla|emy|amy|ymy|imy|ął|ęła|ił|iła|ał|ała|iły|ały|ili|ali))\s/iu;
const DOES_EN =
  /^(?:is|are|was|has|have|can|must|may|will|(?:provid|includ|requir|allow|help|show|mean|giv|mak|creat|contain|describ|depend|support|enabl|reduc|increas|improv|focus|offer|cover)\p{L}*s)\s/iu;
/** It has no doer, or the student is the one. */
const IMPERSONAL =
  /(?<!\p{L})(?:się|należy|trzeba|można|wolno|warto|wymagan[aey]|potrzebn[aey]|konieczn[aey]|\p{L}{3,}(?:ano|ono|ęto|yto)|musisz|możesz|masz|zachowaj|zabierz|zamknij|używaj|korzystaj|pomóż|słuchaj|powiadom|wezwij|zadzwoń|zgłoś|unikaj|reaguj|poinformuj|idź|prosimy|jesteś|powinieneś|you)(?!\p{L})/iu;
const EXISTS =
  /(?<!\p{L})(?:są|jest|czuwa|działa|działają|znajduj\p{L}+|obowiązuj\p{L}+|istniej\p{L}+|powstaj\p{L}+|there)(?!\p{L})/iu;
/** The sentence opens with a circumstance, and the subject comes later, if at all. */
const CIRCUMSTANCE =
  /^\W*(?:w|we|na|do|od|z|ze|za|po|pod|nad|przed|przy|dla|przez|o|u|bez|między|podczas|według|zgodnie|dzięki|poza|oprócz|mimo|wśród|wobec|często|zawsze|najczęściej|zwykle|zazwyczaj|dodatkowo|natychmiast|wciąż|nadal|regularnie|obecnie|dziś|dzisiaj|już|potem|następnie|razem|łącznie|średnio|rocznie|codziennie|in|on|at|for|by|with|from|after|before|often|usually|always)(?!\p{L})/iu;
/** "klienta wystawia" has no subject, and "ubezpieczenie wygasa" has one. */
const NOMINATIVE =
  /(?:(?:a|e)nie|(?:ę|i|y)cie|ość|cja|zja|sja|ctwo|stwo|[^aąeęiouóy]|[^i]e|i|y|o|ia|ka|ma)$/iu;
const OBLIQUE = /(?:ów|ach|ami|om|em|ym|im|ych|ich|ej|ego|emu|ami)$/iu;

/** "Zasada" and "uczelnia" end like verbs, and a real verb comes after them. */
function lacksDoer(text: string): boolean {
  const found = DOES.exec(text);
  return found !== null && (hasVerb(found[0]) || !hasVerb(text.slice(found[0].length)));
}

function hasSubject(bare: string): boolean {
  const text = bare.replace(/^\W+/u, '');
  if (IMPERSONAL.test(text)) return true;
  if (lacksDoer(text) || DOES_EN.test(text)) return false;
  if (!CIRCUMSTANCE.test(text)) return true;
  if (EXISTS.test(text)) return true;
  const verb = (VERB_PL.exec(text) ?? VERB_EN.exec(text))?.index ?? 0;
  const before =
    /(\p{L}+)\s(?:(?:nie|też|także|już|zawsze)\s)?$/u.exec(text.slice(0, verb))?.[1] ?? '';
  return before.length > 2 && NOMINATIVE.test(before) && !OBLIQUE.test(before);
}

/** "Klub zna tę trasę": which one, says another sentence. "Tę samą trasę" points at nothing. */
const POINTING =
  /(?<!\p{L})wtedy(?!\p{L})|wszystkiego, co dalej|(?<!\p{L})prezes(?!\p{L})|analizowan\p{L}+ spraw|_% spraw|\d% spraw|^spółka\s|(?<!\p{L})(?:przedstawion|wspomnian|omówion|wymienion)\p{L}+\s|wszystki\p{L}+ (?:dwa|dwie|trzy|cztery)(?!\p{L})|(?<!\p{L})(?:zgłoś to|obu|oboje|obie|wśród .* są też|(?:dwóch|trzech|czterech|pięciu) poprzedni\p{L}+)(?!\p{L})|(?<!\p{L})(?:jest|są) to(?!\p{L})|(?<!\p{L})(?:ta|ten|taka|taki|takie|takim|takich|takiego|takiej|tę|taką|tej|tych|tego|tym|this|these|such) (?!sam(?:a|ą|ej|ych|ym|ego)(?!\p{L}))\p{L}{4,}(?![\p{L},])/iu;
const NOTHING = /^(?:brak (?:danych|informacji)|no (?:data|information))(?!\p{L})/iu;

/** A finite verb, by the common endings and by the common verbs without one. A title has none. */
const VERBS_PL = [
  'zachowaj|zabierz|zamknij|używaj|korzystaj|pomóż|słuchaj|powiadom|wezwij|zadzwoń|zgłoś|unikaj|reaguj|poinformuj|idź',
  'chce|chcą|przypomina|przypominają|jest|są|ma|mają|sprzyja|sprzyjają|możemy|możesz|musisz|oswaja|może|mogą|musi|muszą|można|trzeba|należy|warto|będzie|będą|daje|dają|bierze|biorą|działa|biegnie|odnosi|odnoszą|przynosi|przynoszą|czeka|czekają|płynie|mija|trwa|trwają|bada|badają|stoi|stoją|rośnie|rosną|maleje|spada|traci|ponosi|to',
  String.raw`był[aoiy]?|powin\p{L}+|został[aoiy]?|zosta(?:je|ją|nie|ną)|\p{L}{2,}(?:uje|ują|ujemy|uj|aje|ają|eje|eją|ywa|iwa|awia|awiają|iemy|ymy|imy|amy|uję|liśmy|łyśmy|ujecie|ajecie|będziecie|żecie|isz|esz|asz|ysz|ało|iło|yło|ano|iono|ęto)`,
  String.raw`\p{L}{2,}(?:ał|ała|ali|ały|ił|iła|ili|iły|ył|yła|yli)(?=\s)`,
  String.raw`\p{L}*(?:wynos|prowadz|chron|płac|rob|mów|dziel|stanow|pochodz|groz|różn|wchodz|zachodz|przychodz|widz|twierdz|mieśc)(?:i|ą)|(?:dotycz|służ|tworz|zależ|licz|łącz|ucz|wierz|kończ|leż|znacz|ważn)(?:y|ą)`,
  String.raw`\p{L}*(?:zawier|wymag|podleg|określ|pozwal|poleg|pomag|zwrac|wrac|powst|umożliwi|otrzym|wspier|składa|opier|sprawdz|wykon|zapewni|spełni|zmieni|używ|zamyk|otwier|ogranicz|zwiększ|zmniejsz|ułatwi|utrudni|wyjaśni|stawi|oznacz|obniż|podnos|korzyst|pyt|czyt|kup|sprzed|szuk|ocen|rozumi|trzym|tract|wlicz|zalicz|nalicz|odlicz|dolicz)(?:a|ają|ą)`,
];
const VERBS_EN = [
  'is|are|was|were|has|have|had|can|cannot|must|may|might|will|would|does|did|should',
  '(?:cost|cover|need|come|swim|open|clos|giv|tak|get|mak|pay|mean|show|hold|keep|start|last|work|help|ris|fall|grow|doubl|lead|depend|includ|requir|allow|provid|appl[iy]|measur|contain|describ|increas|decreas|shift|lie|say|buy|sell|mov|reduc|rais|caus|lower|equal|remain|becom|differ|compar|reject|stay|goes|run|leav|clean|tell|know|want|bring|learn|exceed|fail|respond|repair|not|connect|convert|consist|refer|belong|produc|creat|return|support|explain|represent|identif[iy]|assum|follow|improv|enabl|happen|vary|organi[sz]|combin)(?:e|es|s|ed|d)?',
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
  VERB_PL.test(text) ||
  (!/[ąćęłńóśźż]/iu.test(text.replace(/(?<!\p{L})zł/gu, '')) && VERB_EN.test(text));

/** Not a slide in capitals or a row of names and numbers. */
function isReadable(text: string): boolean {
  const all = text.split(/\s+/).filter(hasText);
  const words = all.filter((word) => /^\W*\p{L}/u.test(word));
  const capitals = words.slice(1).filter((word) => /^\W*\p{Lu}/u.test(word)).length;
  // Names in a sentence with its full stop: "Nadzór sprawuje Klub Rowerowy."
  const most = /\.$/.test(text) ? 0.75 : 0.4;
  return words.length >= 4 && capitals <= words.length * most && words.length >= all.length * 0.65;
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
    // "cięższy niż szosowy" compares with one word.
    const least = ask === 'comparison' ? 1 : 2;
    if (countWords(head) < 2 || countWords(answer) < least || head.length > MAX_QUOTE) return [];
    if (!hasVerb(head) || /(?<!\p{L})(?:dopiero|przede wszystkim|rather)$/iu.test(head.trim()))
      return [];
    // "23% zrezygnowało": of whom? "… , a potem rośnie" is a story.
    if (/^\d+\s?%\s\p{L}+(?:ło|no)(?!\p{L})|,\sa potem\s/iu.test(head)) return [];
    if (
      ask === 'comparison' &&
      (head.length > 100 || /^(?:rok|lat\p{L}*|a year|last)(?!\p{L})/iu.test(answer))
    )
      return [];
    if (UNFINISHED.test(head.trim()) || !isBalanced(head) || !isClosed(head) || SAYING.test(head))
      return [];
    return [{ ask, quote: readable(head), answer, place }];
  };
}

/** "Po naciśnięciu przycisku następuje połączenie z ochroną." */
function whatFollows(place: Span, bare: string): readonly Found[] {
  const found = /^(Po \p{L}+(?:niu|ciu) \p{L}[^,]*?)\snastępuje\s/u.exec(bare);
  if (found === null) return [];
  const [, quote = ''] = found;
  const answer = place.text.slice(quote.length + 1);
  if (countWords(quote) < 3 || countWords(answer) < 3) return [];
  // Which button only the title says, so any other question goes first.
  return [{ ask: 'outcome', quote, answer, place, weight: -1000 }];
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
    if (!hasVerb(answer) || /^\s*mówi się/iu.test(answer)) return [];
    // "Gdy nie mają ubezpieczenia": who?
    const clause = bare.slice(0, comma.index).replace(start, '');
    if (DOES.test(`${clause} `) && !IMPERSONAL.test(bare)) return [];
    if (ask === 'requirement' && hasVerb(clause)) return [];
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
const NAME = /(?:\s\p{Lu}[\p{L}\p{N}]*|(?<!\p{L})\p{Lu}{2,}|\p{Lu}&\p{Lu})\s$/u;
const UNIT =
  /^\s?(?:%|proc|zł|PLN|EUR|euro|USD|€|\$|tys|mln|mld|lat|dni|tyg|miesi|godz|min|ms|osób|punkt|pkt|years?|days?|weeks?|months?|hours?|people|points?|percent)/iu;

function number(place: Span, bare: string): readonly Found[] {
  const { text } = place;
  const open = text.replace(/\((?!(?:wewn|tel)\.)[^()]*\)/gu, (inside) =>
    '_'.repeat(inside.length),
  );
  const found = [...open.matchAll(NUMBER)].filter(({ 0: value, index }) => {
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
    // A piece of a phone number.
    if (/\d[ \u00A0]$/.test(before) || /^[ \u00A0]\d/.test(bare.slice(index + value.length)))
      return false;
    return bare.split(value).length === 2;
  });
  const hasUnit = ({ 0: value, index }: RegExpExecArray) =>
    UNIT.test(bare.slice(index + value.length));
  const best = found.find(hasUnit) ?? found[0];
  if (best === undefined) return [];
  const [value] = best;
  const rest = bare.slice(best.index + value.length);
  // "22% nie próbowało": of whom?
  if (
    !hasText(bare.slice(0, best.index)) &&
    !/^\s?%\s(?:osób|firm|\p{L}+(?:ów|ych|ich|ek|ci|gu))\s/iu.test(rest)
  ) {
    return [];
  }
  // "Jeśli oddałeś 10 stron" is a made-up case.
  // The method of a survey, and three shares in one sentence.
  if (/(?<!\p{L})MOE(?!\p{L})|margin of error|confidence level/u.test(text)) return [];
  if ((text.match(/\d\s?%/g)?.length ?? 0) > 2 && !/\swynosi\s/u.test(text)) return [];
  // The cells of a table in one line.
  if (
    /\d\s?%\s+\d|\svs\s.*\svs\s|^[„«][^”»]*[”»]\s\p{Ll}+\s\d|^(?:różnica\s|(?:badanie|raport) z \d)/iu.test(
      text,
    )
  )
    return [];
  if (text.length > MAX_QUOTE * 1.5 || /^(?:jeśli|jeżeli|gdy) \p{L}+[łl][ae]ś\s/iu.test(text))
    return [];
  const quote = readable(
    `${text.slice(0, best.index)}${GAP}${text.slice(best.index + value.length)}`,
  );
  if (countWords(quote) < 4) return [];
  return [{ ask: 'number', quote, answer: value, place, weight: hasUnit(best) ? 1 : 0 }];
}

/** "Wyjaśniamy, dlaczego …", "zasady, na których stoi": the end says no more than the start. */
const EMPTY_END =
  /^(?:\p{L}{1,3} )?(?:dlaczego|jak|jaki\p{L}*|czy|co|czego|czym|gdzie|kiedy|któr\p{L}+|why|how|what|which|where|when|whose)(?!\p{L})/iu;

/** "Szprycha to pręt, który łączy obręcz z piastą." The student gives the name for the description. */
function definition(place: Span, bare: string): readonly Found[] {
  const isEnglish = /(?<!\p{L})(?:the|of|and|is|are)(?!\p{L})/iu.test(bare);
  const link = isEnglish
    ? /^(\p{Lu}[^,.:;?!–—]{1,60}?)\s(?:is an?|are)\s/u
    : /^(\p{Lu}[^,.:;?!–—]{1,60}?)\sto\s/u;
  const found = link.exec(bare);
  const name = found?.[1]?.trim() ?? '';
  if (found === null || !isName(name) || countWords(name) > 5) return [];
  if (
    /(?:ano|ono|ęto|łby|łoby|ć)$/iu.test(name) ||
    /(?:anie|enie|cie)(?:\s|$)|(?<!\p{L})raz[yu]?(?!\p{L})/iu.test(name) ||
    /(?<!\p{L})(?:dwa|dwie|trzy|cztery)(?!\p{L})/iu.test(name) ||
    CIRCUMSTANCE.test(name) ||
    /^(?:if|when|gdy|jeśli)\s/iu.test(name)
  )
    return [];
  const { text } = place;
  const said = text.slice(found[0].length);
  if (countWords(said) < MIN_DESCRIPTION || said.length > MAX_QUOTE || /!/.test(said)) return [];
  if (
    /^(?:nie|tylko|także|też|również|że|not|only|also)\s|,\s(?:a|natomiast)\s\p{L}+\sto\s/iu.test(
      said,
    )
  )
    return [];
  if (CIRCUMSTANCE.test(said) || hasVerb(said.split(' ').slice(0, 2).join(' '))) return [];
  return [{ ask: 'name', quote: readable(said), answer: text.slice(0, name.length), place }];
}

type Question =
  | 'Co'
  | 'Czego'
  | 'Na czym'
  | 'Na co'
  | 'Do czego'
  | 'Od czego'
  | 'Z czego'
  | 'Za co'
  | 'Przed czym'
  | 'Czym'
  | 'W czym'
  | 'Dokąd'
  | 'Kto'
  | 'Gdzie';
/** What the verb of a sentence is about, and the question that this verb takes. */
const OBJECTS: readonly (readonly [Question, RegExp])[] = (
  [
    [
      'Na czym',
      'polega\\p{L}* na|opiera\\p{L}* się na|skupia\\p{L}* się na|koncentruj\\p{L}+ się na',
    ],
    ['W czym', 'pomaga(?:ją)?'],
    [
      'Dokąd',
      '(?:należy|trzeba|można) (?:przekazać|zgłosić|skierować|wysłać|dostarczyć|oddać|zwrócić) do',
    ],
    ['Na co', 'wpływa\\p{L}* na|pozwala\\p{L}* na|wskazuj\\p{L}+ na'],
    [
      'Do czego',
      'prowadz(?:i|ą) do|dąż(?:y|ą) do|służ(?:y|ą) do|odnos(?:i|zą) się do|przyczynia\\p{L}* się do|sprowadza\\p{L}* się do',
    ],
    ['Od czego', '(?:zależ(?:y|ą)|biegn(?:ie|ą)|licz(?:y|ą) się|zaczyna(?:ją)? się) od'],
    ['Z czego', 'składa\\p{L}* się z|wynika\\p{L}* z|korzysta\\p{L}* z'],
    ['Za co', 'odpowiada\\p{L}* za'],
    ['Przed czym', 'chroni(?:ą)? przed'],
    [
      'Czym',
      String.raw`(?:jest|są) (?:zabezpieczon|potwierdzon|mierzon|spowodowan|uwarunkowan|ograniczon|objęt)\p{L}+|(?:zajmuj|różni|charakteryzuj|kieruj)(?:e|ą)? się`,
    ],
    [
      'Gdzie',
      String.raw`(?:znajduj(?:e|ą)|mieści|mieszczą|odbywa(?:ją)?) się(?=\s(?:w|na|przy|we)\s)`,
    ],
    [
      'Co',
      String.raw`(?:pokazuj|wskazuj|zakłada|podkreśla|oznacza|twierdz|przewiduj)(?:e|ą|ją|i)?(?=,\sże\s)|(?:pokaza|wykaza|stwierdzi)(?:ł|ła|ło|li|ły)(?=,\sże\s)`,
    ],
    [
      'Co',
      String.raw`(?:może|mogą|musi|muszą|powin\p{L}+) (?:\p{L}+ować|zwiększać|zmniejszać|zwiększyć|zmniejszyć|wzmacniać|ograniczać|ograniczyć|ułatwiać|utrudniać|zapewnić|zapewniać|wspierać|poprawić|poprawiać|obniżyć|obniżać|zmienić|zmieniać|tworzyć|stworzyć|osiągnąć|spełniać|spełnić|zawierać|obejmować)`,
    ],
    ['Czego', 'wymaga(?:ją)?|dotycz(?:y|ą)|używa(?:ją)?|potrzebuj(?:e|ą)|unika(?:ją)?'],
    [
      'Co',
      '(?:obejmuj|oferuj|pokazuj|opisuj|powoduj|monitoruj|wykorzystuj|buduj|porównuj|reprezentuj|przechowuj|generuj|kształtuj|organizuj|koordynuj|przyjmuj|otrzymuj|definiuj|eliminuj|integruj|zastępuj|przejmuj|realizuj|identyfikuj|hamuj|dopuszczaj|utrwalaj|kontroluj|sprawuj|prowokuj|oferuj|wymusz|rekomenduj|proponuj|akceptuj|sugeruj|konsumuj|produkuj|finansuj|gwarantuj|wyróżniaj|zgłaszaj|promuj|odzwierciedl)(?:e|ą)|(?:umożliwia|zapewnia|zwiększa|zmniejsza|ogranicza|zawiera|określa|wyznacza|przedstawia|obniża|poprawia|ułatwia|utrudnia|wyraża|ustala|sprawdza|ocenia|bada|przetwarza|wspomaga|wybiera|wprowadza|dostarcza|posiada|spełnia|osiąga|uwzględnia|wzmacnia|wyjaśnia|rozwija|napędza|sygnalizuje|zabezpiecza|oznacza|dopuszcza|rozróżnia|przyciąga|uruchamia|zmienia)(?:ją)?|(?:mierz|łącz)(?:y|ą)|(?:podnos|ponos|stanow|gromadz)(?:i|ą|zą)',
    ],
  ] as const
).map(([question, verbs]) => [question, new RegExp(`\\s(?:${verbs})(?=[\\s,])`, 'iu')]);
/** The verb first, because the question for it repeats it: "Good brakes require …. Require what?" */
const OBJECTS_EN =
  /\s(?:(?:require|include|provide|support|improve|increase|reduce|show|contain|create|define|describe|measure|enable|cover|mean|represent|produce|explain|identif(?:y|ie)|combine|compare)s?|depends? on|consists? of|leads? to|refers? to|focus(?:es)? on)(?=\s)/iu;
/** "Mogą inwestować w szkolenia" does not say what they invest. */
const PREPOSITION = /^\s(?:w|we|na|do|od|z|ze|za|po|pod|dla|przez|przy|o)\s/iu;
const EXCLUDES = /^\s(?:oferuj|obejmuj|dotycz|zależ|zawiera|zapewnia)/iu;
const MAX_SUBJECT = 90;
const MAX_OBJECT = 260;

/** "Bariery hamują …": which ones? Two words say it, and so does the title. */
const isSpecific = (subject: string, title: string) => {
  const words = subject.replace(/\snie$/iu, '').match(/\p{L}{3,}/gu) ?? [];
  // "Wysiłku wymaga wybór" turns the two around.
  if (/^(?:uczelnia|akademia|the (?:university|school))(?!\p{L})/iu.test(subject)) return true;
  if (/^(?:\d|każd|część|niektór|nasz|kolejn|\p{L}+(?:ego|ej)\s|dane\s)/iu.test(subject))
    return false;
  return (
    words.length > 1 || (words[0] !== undefined && fold(title).includes(fold(words[0]).slice(0, 5)))
  );
};

/** "Help Point umożliwia szybki kontakt z ochroną." Who or what is named, and what it does to what. */
function object(place: Span, bare: string, title = ''): readonly Found[] {
  const { text } = place;
  if (!/[.;!]["”»)]*$/.test(text)) return [];
  const main = (VERB_PL.exec(bare) ?? VERB_EN.exec(bare))?.index ?? -1;
  const polish = OBJECTS.flatMap(([question, verb]) => {
    const found = verb.exec(bare);
    return found === null ? [] : [{ question, found }];
  }).toSorted((a, b) => a.found.index - b.found.index || b.found[0].length - a.found[0].length)[0];
  const english = polish === undefined ? OBJECTS_EN.exec(bare) : null;
  const found = polish?.found ?? english;
  if (!found || found.index + 1 !== main || main > MAX_SUBJECT) return [];
  const subject = bare.slice(0, main).trim();
  // What something is not has no end of answers, and what it does not cover is one thing.
  const isDenied = /\snie$/iu.test(subject) && EXCLUDES.test(found[0]);
  if (!isDenied && /\s(?:nie|zawsze|często|tylko|też|także|również)$/iu.test(subject)) return [];
  const isTurned = /^(?:nadzór|budżet|kontrolę|opiekę|władzę)(?!\p{L})/iu.test(subject);
  if (!(isTurned || isSpecific(subject, title)) || /,/.test(subject) || CIRCUMSTANCE.test(subject))
    return [];
  // "Tworzy i promuje marki" names nobody, and "Biur prawie nie ma" is about what is not there.
  if (/^\p{L}:|\s(?:i|oraz|a|and|or|prawie nie)$|^(?:the|an?|this|to)$/iu.test(subject)) return [];
  const end = found.index + found[0].length;
  const answer = text.slice(end);
  const least = /^\s(?:jest|są)\s/iu.test(found[0]) ? 1 : 2;
  if (countWords(answer) < least || answer.length > MAX_OBJECT || EMPTY_END.test(answer.trim()))
    return [];
  if (
    /^,(?!\sże\s)|^\s(?:się|że|to|tylko|również|także|jednak|więc|też|tak|on|to|of|that)\s/iu.test(
      answer,
    )
  )
    return [];
  const verb = `${isDenied ? 'nie ' : ''}${found[0].trim().toLowerCase()}`;
  if (/^(?:Co|Czego|Czym)$/.test(polish?.question ?? '') && PREPOSITION.test(answer)) return [];
  // "Budżet kontroluje kierownik": what comes first is what the other one does something with.
  const usual = isTurned && polish?.question === 'Co' ? 'Kto' : polish?.question;
  const question = isDenied && usual === 'Co' ? 'Czego' : usual;
  const asked =
    question === undefined
      ? `${verb.charAt(0).toUpperCase()}${verb.slice(1)} what`
      : `${question} ${withoutPreposition(verb, question)}`;
  return [{ ask: 'object', quote: readable(text.slice(0, end)), answer, place, asked }];
}

/** "Czym się zajmuje?": "się" comes before the verb, and the preposition is in the question. */
function withoutPreposition(verb: string, question: Question): string {
  // Polish asks "Kto sprawuje?" also about many.
  if (question === 'Kto') return verb.replace(/ują$/u, 'uje').replace(/ają$/u, 'a');
  if (/^(?:Co|Czego)$/.test(question)) return verb;
  const bare = verb.replace(/\s(?:na|do|od|z|za|przed)$/u, '');
  return bare.endsWith(' się') ? `się ${bare.slice(0, -' się'.length)}` : bare;
}

/** What stands between two commas and is no item: a clause, or a remark. */
const NO_ITEM =
  /^\s*(?:(?:\p{L}{1,4}\s)?(?:któr\p{L}+|że|aby|by|żeby|gdy|jeśli|jeżeli|gdzie|co|jak|jaki\p{L}*|kiedy|ale|lecz|więc|czyli|nie tylko|podaj|np|m\.in|bo|ponieważ|gdyż|dlatego|zwłaszcza|szczególnie|także|również|w tym|tj|tzn|natomiast|chociaż|choć|a|(?:polegając|wynikając|obejmując|dotycząc)\p{L}+|which|that|who|when|if|because|such as|including|but|so|especially))(?![\p{L}])/iu;
const MAX_ITEM_WORDS = 9;
/** A definition cut at its commas is no list. */
const MAX_HEAD = 16;
const INSTRUCTION =
  /^\s*(?:nie )?(?:zachowaj|zabierz|zamknij|używaj|korzystaj|pomóż|słuchaj|powiadom|wezwij|zadzwoń|zgłoś|unikaj|reaguj|poinformuj|idź)(?!\p{L})/iu;

/** "Kamery obejmują wejścia, korytarze, sale i parking." The first item shows what is listed. */
function series(place: Span, bare: string): readonly Found[] {
  const { text } = place;
  const commas = [...bare.matchAll(/,\s/g)].map(({ index }) => index);
  if (commas.length < 2) return [];
  const parts = commas.map((at, index) => bare.slice(at + 1, commas[index + 1] ?? bare.length));
  const isItem = (part: string) =>
    !NO_ITEM.test(part) &&
    !/^\s*(?:w|we|na|do|od|z|ze|za|po|pod|bez|dla|przez|przy|in|on|at|with|without)\s/iu.test(
      part,
    ) &&
    (!hasVerb(part) || INSTRUCTION.test(part)) &&
    countWords(part) >= 1 &&
    countWords(part) <= MAX_ITEM_WORDS;
  const lastOther = parts.findLastIndex((part) => !isItem(part));
  const from = lastOther + 1;
  if (parts.length - from < 2 || /(?<!\p{L})(?:iloczyn|iloraz|suma|różnica)/iu.test(bare))
    return [];
  // Without "i" before the last one it may be a remark, or a list that goes on.
  if (parts.length - from < 3 && !/\s(?:i|oraz|lub|albo|and|or)\s/iu.test(parts.at(-1) ?? ''))
    return [];
  const at = commas[from] ?? 0;
  const head = text.slice(0, at);
  if (head.length > MAX_QUOTE || countWords(head) < 2 || !isBalanced(head)) return [];
  return [{ ask: 'series', quote: readable(head), answer: text.slice(at + 1), place }];
}

// --- Words

const countWords = (text: string) => text.match(/\p{L}{2,}/gu)?.length ?? 0;

/** Not "Dla spółki, " or "Rośnie i ": the main part of the sentence comes later. */
const isClosed = (text: string) =>
  !/:$|(?<!\p{L})(?:i|a|oraz|lub|albo|że|ale|to|nie|może|mogą|musi|muszą|również|także|też|and|or|that|but|not|also|may|jest|są|is|are)$/iu.test(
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
