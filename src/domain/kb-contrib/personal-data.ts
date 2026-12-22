import { redactApiKeys } from '../redaction/redact-api-keys';

// The rules follow scripts/lib/gate3-pii.ts in olortano/mindmap-kb.

export interface PersonalData {
  readonly rule: 'email' | 'phone' | 'lecturer';
  readonly match: string;
}

// Names that may follow an academic title. A surname stands alone only when a lecturer of today is
// unlikely to have it.
const HISTORICAL_FULL_NAMES = [
  'Albert Einstein',
  'Alan Turing',
  'Emmy Noether',
  'Enrico Fermi',
  'Erwin Schrödinger',
  'Isaac Newton',
  'John von Neumann',
  'Ludwig Boltzmann',
  'Maria Skłodowska-Curie',
  'Marie Curie',
  'Max Planck',
  'Niels Bohr',
  'Paul Dirac',
  'Richard Feynman',
  'Richard P. Feynman',
  'Stefan Banach',
  'Werner Heisenberg',
];
const HISTORICAL_SURNAMES = [
  'Einstein',
  'Feynman',
  'Heisenberg',
  'Schrödinger',
  'Skłodowska-Curie',
];
const HISTORICAL_NAMES = [
  ...HISTORICAL_SURNAMES,
  ...HISTORICAL_FULL_NAMES,
  ...HISTORICAL_FULL_NAMES.map((name) => name.replace(/^(\p{Lu})\p{L}+/u, '$1.')),
];

// Every repetition has a limit: without one, a long text with no "@" takes quadratic time.
const AT = '(?:@|\\s{0,3}[[({]\\s{0,3}(?:at|małpa)\\s{0,3}[\\])}]\\s{0,3})';
const DOT = '(?:\\.|\\s{0,3}[[({]\\s{0,3}(?:dot|kropka)\\s{0,3}[\\])}]\\s{0,3})';
const EMAIL = new RegExp(
  `[\\p{L}\\d._%+-]{1,64}${AT}(?:[\\p{L}\\d-]{1,63}${DOT}){1,8}\\p{L}{2,24}`,
  'giu',
);

// The gates run on every key press, and a search with a lookbehind for letters is slow in WebKit.
// Every match needs one of these, and most texts have none.
const AT_SIGN = /@|[[({]\s{0,3}(?:at|małpa)/i;
const LONG_NUMBER = /\d[\d ()./-]{5,}\d/;

const MOBILE = '(?:45|50|51|53|57|60|66|69|72|73|78|79|88)';
const LANDLINE =
  '(?:1[2-8]|2[2-5]|29|3[2-4]|4[1-4]|46|48|52|5[4-6]|5[89]|6[1-35]|6[78]|71|7[4-7]|8[1-79]|9[145])';
const NOT_AFTER_NUMBER = '(?<![\\p{L}\\d_.,+/-]|\\d[ -])';
const NOT_BEFORE_NUMBER = '(?![\\p{L}\\d_]|[.,]\\d|[ -]\\d)';
const PHONES = [
  // International: + or 00, country code, then groups of digits
  /(?<![\p{L}\d_)}\].,])(?:\+|00)[1-9]\d{0,2}(?:[ ./-]?\(?\d{1,5}\)?){2,6}/gu,
  // Any digits after "tel.", "phone:" and similar words
  /(?<!\p{L})(?:tel|telefon\p{L}*|kom|komórk\p{L}*|phone|mobile|whatsapp|faks|fax)\.?(?:\s(?:nr|no|numer|number))?\.?\s{0,3}:?\s{0,3}\(?\d[\d ()/-]{5,20}\d/giu,
  // Polish mobile: NNN NNN NNN, NNN-NNN-NNN, NNNNNNNNN
  new RegExp(`${NOT_AFTER_NUMBER}${MOBILE}\\d([ -]?)\\d{3}\\1\\d{3}${NOT_BEFORE_NUMBER}`, 'gu'),
  // Polish landline: NN NNN NN NN, (NN) NNN-NN-NN
  new RegExp(
    `${NOT_AFTER_NUMBER}(?:\\(${LANDLINE}\\)|${LANDLINE})[ -]\\d{3}[ -]\\d{2}[ -]\\d{2}${NOT_BEFORE_NUMBER}`,
    'gu',
  ),
  // North American: (NNN) NNN-NNNN, NNN-NNN-NNNN
  new RegExp(
    `${NOT_AFTER_NUMBER}(?:\\([2-9]\\d{2}\\) ?|[2-9]\\d{2}-)\\d{3}-\\d{4}${NOT_BEFORE_NUMBER}`,
    'gu',
  ),
];

const anyCase = (word: string) =>
  [...word].map((letter) => `[${letter.toUpperCase()}${letter}]`).join('');
const oneOf = (words: readonly string[]) => `(?:${words.map(anyCase).join('|')})`;
const GAP = '(?:\\.\\s*|\\s+)';
export const TITLE_WORDS = ['profesor', 'professor', 'prof', 'dr', 'hab', 'mgr', 'inż', 'inz'];
const TITLE = `${oneOf(TITLE_WORDS)}${GAP}`;
const TITLE_FILLER = `${oneOf(['nadzw', 'zw', 'uczelni', 'med', 'arch', 'n'])}${GAP}`;
const TITLES = `${TITLE}(?:${TITLE}|${TITLE_FILLER}){0,8}`;
const ROLE_STEMS = ['prowadząc', 'wykładowc'];
const ROLE_WORDS = ['lecturer', 'instructor'];
const ROLE = `(?:${oneOf(ROLE_STEMS)}\\p{L}*|${oneOf(ROLE_WORDS)})`;
const NAME_WORD = '\\p{Lu}(?:\\p{L}+|\\.)';
const NAME = `${NAME_WORD}(?:(?:\\s*-\\s*|\\s+|(?<=\\.))(?:(?:von|van|de|der|di)\\s+)*${NAME_WORD})*`;
// Only the titles ignore case. A name must start with a capital, so there is no `i` flag.
const LECTURER = new RegExp(
  `(?<![\\p{L}\\d_])(?:(?<role>${ROLE}(?:(?:\\s+\\p{Ll}+){0,3}\\s*[:–—-]\\s*|\\s+))(?<roleTitles>${TITLES})?|(?<titles>${TITLES}))(?<name>${NAME})`,
  'gu',
);

const TITLE_OR_ROLE = new RegExp([...TITLE_WORDS, ...ROLE_STEMS, ...ROLE_WORDS].join('|'), 'i');

/** Folds look-alikes such as a full-width @, and drops invisible characters that split a match. */
export function normalize(text: string): string {
  return text.normalize('NFKC').replace(/\u00AD|[\u200B-\u200D]|\u2060|\uFEFF/g, '');
}

export function findPersonalData(raw: string): readonly PersonalData[] {
  const text = normalize(raw);
  return [...findEmails(text), ...findPhones(text), ...findLecturers(text)];
}

function findEmails(text: string): PersonalData[] {
  if (!AT_SIGN.test(text)) return [];
  return [...text.matchAll(EMAIL)].map(([match]) => ({ rule: 'email', match }));
}

function findPhones(text: string): PersonalData[] {
  // Digits inside a link belong to a DOI or an ISBN.
  const withoutLinks = text.replace(/https?:\/\/[^\s"'<>]+/g, (link) => ' '.repeat(link.length));
  if (!LONG_NUMBER.test(withoutLinks)) return [];
  const found: { readonly match: string; readonly from: number; readonly to: number }[] = [];
  for (const pattern of PHONES) {
    for (const { 0: match, index: from } of withoutLinks.matchAll(pattern)) {
      const to = from + match.length;
      const overlaps = found.some((other) => from < other.to && to > other.from);
      if (!overlaps && isPhone(match)) found.push({ match, from, to });
    }
  }
  return found.map(({ match }) => ({ rule: 'phone', match }));
}

function isPhone(match: string): boolean {
  const digits = match.replace(/\D/g, '');
  const isInternational = /^(?:\+|00)/.test(match);
  if (digits.length < 7) return false;
  if (isInternational && (digits.length < 9 || digits.length > 17)) return false;
  const isSignedDecimal = /^\+\d+\.\d+$/.test(match);
  const isRoundNumber = /0{6}$/.test(digits);
  const isBinaryNumber = /^[01]+$/.test(digits);
  return !isSignedDecimal && !isRoundNumber && !isBinaryNumber;
}

function findLecturers(text: string): PersonalData[] {
  if (!TITLE_OR_ROLE.test(text)) return [];
  return [...text.matchAll(LECTURER)].flatMap((found): PersonalData[] => {
    const { role, roleTitles, titles, name = '' } = found.groups ?? {};
    const words = name
      .split(/[\s-]+/)
      .filter((word) => !word.endsWith('.') && !TITLE_WORDS.includes(word.toLowerCase()));
    // One capitalised word after a role without a colon may be anything: "Wykładowca Statystyki".
    const needsFullName =
      role !== undefined && roleTitles === undefined && !/[:–—-]\s*$/.test(role);
    if (words.length < (needsFullName ? 2 : 1) || isHistorical(name)) return [];
    if (words.length === 1 && isDifferential(titles, text.slice(0, found.index))) return [];
    return [{ rule: 'lecturer', match: found[0] }];
  });
}

function isHistorical(name: string): boolean {
  const spaced = `${name.replace(/\s+/g, ' ')} `;
  return HISTORICAL_NAMES.some((known) => spaced.startsWith(`${known} `));
}

/** "W = ∫ F dr. Praca..." has the differential dr, and not a doctor called Praca. */
function isDifferential(titles: string | undefined, before: string): boolean {
  if (titles === undefined || !/^dr\.?\s*$/.test(titles)) return false;
  const clause =
    before
      .slice(-200)
      .split(/[.;:!?\n]/)
      .at(-1) ?? '';
  return /[∫∮=]|\\o?int/.test(clause);
}

export function hasSecret(raw: string): boolean {
  return [raw, normalize(raw)].some((text) => redactApiKeys(text) !== text);
}

export function maskPersonalData({ rule, match }: PersonalData): string {
  switch (rule) {
    case 'email':
      return `${[...match][0]}***@***`;
    case 'phone':
      return `***${match.replace(/\D/g, '').slice(-2)}`;
    case 'lecturer':
      return match.replace(/(\p{Lu})\p{L}+(?=[\s-]|$)/gu, '$1***');
  }
}

export function maskPrivateData(raw: string): string {
  const masked = findPersonalData(raw).reduce(
    (text, found) => text.replace(found.match, () => maskPersonalData(found)),
    normalize(raw),
  );
  return redactApiKeys(masked);
}
