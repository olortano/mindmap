import { fold } from '../knowledge/fold';
import { type Block, hasText } from './sections';

export interface Term {
  readonly term: string;
  readonly definition: string;
}

export const MAX_TERM_WORDS = 6;
/** A paragraph can have a dash in the middle of a sentence, so its term must be shorter. */
export const MAX_WORDS_IN_PARAGRAPH = 4;
/** Words before a colon that say what the sentence is, and not what it is about. */
const NOT_A_TERM =
  /^(?:zrod(?:lo|la)|sources?|uwag[ai]|note|(?:\S+ )?wnios(?:ek|ki)|conclusions?|przyklad(?:y|owo)?|examples?|np\.?|e\.g\.?|(?:\S+ )?(?:teza|zasada)|definicja|definition|pytani[ea]|questions?|czas|cel|dane|wiecej.*|por\.?|zob\.?|pamietaj|termin|temat|https?)$/;
const SENTENCE =
  /(?:^|\s)(?:sie|jest|sa|ma|maja|moze|moga|mozna|nalezy|trzeba|musi|powinn[aoy]|powinien|is|are|has|have|can|must|should)(?:\s|$)/;

/** "Popyt – ilość dobra, którą chcą kupić nabywcy" or "Kapitał: co najmniej 5000 zł". */
export function splitTerm(text: string, maxWords = MAX_TERM_WORDS): Term | null {
  const [, term = '', mark = '', definition = ''] =
    /^(.{2,100}?)(\s+[–—-]\s+|:\s+)(\S.*)$/su.exec(text) ?? [];
  if (!/\p{L}{2}/u.test(term) || !hasText(definition)) return null;
  if (/[.;!?…]\s|[,|]$/.test(term) || (/\d$/.test(term) && /^\d/.test(definition))) return null;
  if (term.split('(').length !== term.split(')').length) return null;
  const name = fold(term).replace(/\s*\([^()]*\)/g, '');
  if (name.split(' ').length > maxWords || SENTENCE.test(name) || NOT_A_TERM.test(name))
    return null;
  const isPlain = maxWords === MAX_TERM_WORDS && !mark.startsWith(':');
  return isPlain || !name.includes(',') ? { term, definition } : null;
}

/** "Zapasy – rzeczowe składniki majątku", and not "Kapitał: co najmniej 5000 zł". */
export function isDashed(text: string, maxWords = MAX_WORDS_IN_PARAGRAPH): boolean {
  const term = splitTerm(text, maxWords);
  return term !== null && /^\s+[–—-]\s/.test(text.slice(term.term.length));
}

const MAX_LABEL_WORDS = 10;

/** A short line without a full stop, which can be the title of the text below it. */
export function isLabel(line: string): boolean {
  // "Widoczność · Wyświetlenia, kliknięcia" is a name with its details.
  const [text = ''] = line.split(' · ');
  return (
    text.length <= 90 &&
    /^\(?(?:[\p{Lu}\p{Lo}\p{N}]|\p{Ll}-\p{Lu})/u.test(text) &&
    /\p{L}{2}|\p{Lo}/u.test(text) &&
    !/(?:[.,;:!?…]["”»)]?|\d%)$/.test(text) &&
    // "Aktywa = pasywa" is a formula.
    !/,|: |=|https?:|\n/.test(text) &&
    text.split(' ').length <= MAX_LABEL_WORDS &&
    // A row of a table or of a timetable.
    (text.match(/\d+(?:[.,–-]\d+)*/g) ?? []).length < 4 &&
    !/\d\.\d{2}\.\d{4}/.test(text) &&
    // The end of a quotation.
    !/^[^„“"]*”/.test(text) &&
    // "1 uporządkować proces zarządzania" is an item of a list.
    !/^\d{1,2} \p{Ll}+ \S+ \S/u.test(text)
  );
}

export const canStart = (text: string) => isLabel(text.replace(/\?$/, ''));

/** A line in capitals. */
export function isCaption(text: string): boolean {
  if (text.length > 120 || /\p{Ll}| \| |=|^\d+%/u.test(text) || !/\p{Lu}{3}/u.test(text))
    return false;
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  return letters >= 5 || (letters >= 4 && text.includes(' '));
}

/** Whether a text can explain the name above it. In a diagram, a name stands above another name. */
export const explains = (text: string) =>
  /\p{Ll}/u.test(text) && /^.{25}|^\(?\p{Ll}|[.!?]$/su.test(text);

/** Several numbers in a row have lost their labels, and then no order of the lines can be trusted. */
export function isChart(blocks: readonly Block[], counters: ReadonlySet<string>): boolean {
  let count = 0;
  return blocks.some((block) => {
    const isNumber = block.kind === 'line' && /^\d{1,4}(?:[.,]\d+)?\s?%?$/.test(block.text);
    count = isNumber && !counters.has(block.text) ? count + 1 : 0;
    return count > 2;
  });
}
