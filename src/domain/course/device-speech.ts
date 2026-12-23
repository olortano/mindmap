import { fold } from '../knowledge/fold';
import type { Place } from './place';
import {
  type Content,
  cutPlace,
  firstSentence,
  hasText,
  type Line,
  placesOf,
  sentenceEnds,
} from './sections';

/** Characters in a part of a text that has no headings. */
const PART = 600;
const PIECE = 300;
/** A recording without punctuation has longer ones. */
const MAX_SENTENCE = 300;

/** A text is named by its first sentence. A recording can start it with a time. */
export function titleOf(text: string): string {
  const title = firstSentence(text).replace(/^\d{1,2}(?::\d{2}){1,2}\s+/, '');
  return title.replace(/[.,;:]$/, '');
}

/** Cuts a text into parts of similar size, each named by words of its own. */
export function inParts(lines: readonly Pick<Line, 'text' | 'places'>[]): Content {
  const total = lines.reduce((sum, { text }) => sum + text.length, 0);
  const count = Math.max(1, Math.round(total / PART));
  const groups: { readonly text: string; readonly places: readonly Place[] }[][] = Array.from(
    { length: count },
    () => [],
  );
  let before = 0;
  for (const { text, places } of lines) {
    for (const piece of toPieces(text)) {
      const index = Math.floor(((before + piece.length / 2) / total) * count);
      groups[Math.min(index, count - 1)]?.push({ text: piece, places });
      before += piece.length;
    }
  }
  const filled = groups.filter((pieces) => pieces.length > 0);
  const texts = filled.map((pieces) => pieces.map(({ text }) => text));
  const sentences = lines.reduce((sum, { text }) => sum + sentenceEnds(text).length, 0);
  const isWritten = sentences >= total / MAX_SENTENCE;
  const names = isWritten ? texts.map(([start = '']) => titleOf(start)) : namesOf(texts);
  const children = filled.map((pieces, index) => ({
    title: names[index] ?? '',
    places: placesOf(pieces),
    paragraphs: pieces.map(({ text }) => text),
    children: [],
  }));
  return { places: [], paragraphs: [], children };
}

function toPieces(paragraph: string): readonly string[] {
  const pieces: string[] = [];
  let rest = paragraph;
  while (rest.length > PIECE * 2) {
    const end = cutPlace(rest, PIECE);
    pieces.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  return [...pieces, rest].filter(hasText);
}

interface Word {
  readonly text: string;
  /** Polish words change their endings, and the start is enough to tell them apart. */
  readonly stem: string;
  readonly isKeyword: boolean;
}

interface Phrase {
  readonly words: readonly Word[];
  /** Whether it starts where the author started, and not in the middle of a thought. */
  readonly isOpening: boolean;
}

const STEM = 6;
const PHRASE_WORDS = 6;
const OPENING_BONUS = 1.3;
/** Words that say nothing about a topic, by their stems. */
const FILLER = new Set(
  (
    'albo bardzo beda bedzie byla bylo chcial chodzi czyli daje dlateg dobrze dzien dzisia gdyz gdzie ' +
    'jakby jako jednak jego jest jeszcz jezeli jesli kiedy koniec ktora ktore ktoreg ktorej ' +
    'ktory ktoryc lecz mamy moga moze mozemy mozna musimy naprzy nawet nich niech oczywi oraz ostatn panstw ' +
    'poniew potem powiem powied prosze przed przejd przez przykl pytani rownie rozumi sobie ' +
    'spojrz taka taki takie tego temu teraz troche tutaj tych tylko wiec wlasci wszyst ' +
    'wtedy zaczni zajmie zatem zawsze znaczy zobacz ' +
    'about actual after also becaus been before being could does exampl from going have here ' +
    'into just know like mean means more most okay other really right should some someth start ' +
    'than that their them then there these they thing things think this those today very well ' +
    'were what when where wherea which will with would your'
  ).split(' '),
);

/** A noun after one of these is not right without it: "w błonie". */
const SMALL = new Set(
  'w we z ze na do od po pod nad przy dla bez o u in on at of for by'.split(' '),
);

/** For every group, the phrase whose words are frequent in it and rare in the others. */
function namesOf(groups: readonly (readonly string[])[]): readonly string[] {
  const known = new Map<string, Word>();
  const sentences = groups.map((texts) => texts.flatMap((text) => wordsBetweenMarks(text, known)));
  const counts = sentences.map((ofGroup) => {
    const count = new Map<string, number>();
    for (const { stem, isKeyword } of ofGroup.flat()) {
      if (isKeyword) count.set(stem, (count.get(stem) ?? 0) + 1);
    }
    return count;
  });
  const spread = new Map<string, number>();
  for (const stem of counts.flatMap((count) => [...count.keys()])) {
    spread.set(stem, (spread.get(stem) ?? 0) + 1);
  }
  const taken = new Set<string>();
  return groups.map((texts, index) => {
    const weigh = (stem: string) =>
      Math.log2(1 + (counts[index]?.get(stem) ?? 0)) *
      Math.log2(1 + groups.length / (spread.get(stem) ?? 1));
    let best = { name: '', score: 0 };
    for (const { words, isOpening } of (sentences[index] ?? []).flatMap(phrasesOf)) {
      const stems = new Set(words.flatMap(({ stem, isKeyword }) => (isKeyword ? [stem] : [])));
      const sum = [...stems].reduce((total, stem) => total + weigh(stem), 0);
      const score = (sum / (words.length + 2)) * (isOpening ? OPENING_BONUS : 1);
      if (score <= best.score) continue;
      const name = words.map(({ text }) => text).join(' ');
      if (!taken.has(fold(name))) best = { name, score };
    }
    const name = best.name || (texts[0] ?? '');
    taken.add(fold(name));
    return name.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
  });
}

function wordsBetweenMarks(text: string, known: Map<string, Word>): readonly (readonly Word[])[] {
  return text.split(/[.,;:!?…()[\]"„”«»|]+/).map((part) =>
    part
      .split(' ')
      .filter((word) => hasText(word))
      .map((word) => {
        const seen = known.get(word) ?? toWord(word);
        known.set(word, seen);
        return seen;
      }),
  );
}

function toWord(text: string): Word {
  const letters = fold(text).replace(/[^\p{L}]/gu, '');
  const stem = letters.slice(0, STEM);
  const isAcronym = /^\p{Lu}{2,}\d*$/u.test(text);
  return { text, stem, isKeyword: isAcronym || (letters.length > 3 && !FILLER.has(stem)) };
}

/** Every few words in a row, from the first keyword to the last. */
function phrasesOf(words: readonly Word[]): readonly Phrase[] {
  const opening = words.findIndex(({ isKeyword }) => isKeyword);
  const starts = Math.max(1, words.length - PHRASE_WORDS + 1);
  return Array.from({ length: starts }, (_, start) => {
    const window = words.slice(start, start + PHRASE_WORDS);
    const first = window.findIndex(({ isKeyword }) => isKeyword);
    const last = window.findLastIndex(({ isKeyword }) => isKeyword);
    const before = words[start + first - 1];
    const small = before !== undefined && SMALL.has(before.stem) ? [before] : [];
    return {
      words: first === -1 ? [] : [...small, ...window.slice(first, last + 1)],
      isOpening: start + first === opening,
    };
  }).filter((phrase) => phrase.words.length > 1);
}
