import { hasText } from '../course/sections';
import type { StudySubject } from '../kb-intake/study-set';
import type { Locale } from '../tutor/words';
import type { OpenTest } from './open-test';
import { referenceOf } from './reference';

/** A piece of the material that one question can ask about. */
export interface Passage {
  readonly about: string;
  readonly kind: 'topic' | 'term';
  readonly text: string;
  readonly terms: readonly string[];
  /** Set when the material brings a question of its own, as a flashcard does. */
  readonly question: string | null;
}

/** Takes turns between the sources and kinds, and comes back to a place only after all the others. */
export function passagesOf(sources: readonly StudySubject[], locale: Locale): readonly Passage[] {
  const inTurns = interleave(
    sources.map((source) =>
      interleave([
        flashcardPassages(source, locale),
        topicPassages(source, locale),
        termPassages(source, locale),
      ]),
    ),
  ).filter(({ about, text }) => hasText(about) && hasText(text));
  const met = new Map<string, number>();
  return inTurns
    .map((passage) => {
      const round = met.get(passage.about) ?? 0;
      met.set(passage.about, round + 1);
      return { passage, round };
    })
    .sort((a, b) => a.round - b.round)
    .map(({ passage }) => passage);
}

function flashcardPassages({ flashcards, topics }: StudySubject, locale: Locale): Passage[] {
  const titles = new Map(topics.map(({ id, title }) => [id, title[locale]]));
  return flashcards.map(({ topicId, question, answer }) => ({
    about: titles.get(topicId) ?? question[locale],
    kind: 'topic',
    text: answer[locale],
    terms: [],
    question: question[locale],
  }));
}

function topicPassages({ topics, glossary }: StudySubject, locale: Locale): Passage[] {
  return topics
    .filter(({ body }) => saysSomething(body[locale]))
    .map(({ title, body, glossaryIds }) => ({
      about: title[locale],
      kind: 'topic',
      text: body[locale],
      terms: glossary.filter(({ id }) => glossaryIds.includes(id)).map(({ term }) => term[locale]),
      question: null,
    }));
}

const MIN_WORDS = 3;

/** The first slide of a lecture often holds only "Wykład 3" under its title. */
function saysSomething(text: string): boolean {
  return (text.match(/\p{L}{2,}/gu)?.length ?? 0) >= MIN_WORDS;
}

function termPassages({ glossary }: StudySubject, locale: Locale): Passage[] {
  return glossary.map(({ term, definition }) => ({
    about: term[locale],
    kind: 'term',
    text: definition[locale],
    terms: [],
    question: null,
  }));
}

/** The first of each list, then the second of each, and so on. */
function interleave<T>(lists: readonly (readonly T[])[]): readonly T[] {
  const longest = Math.max(0, ...lists.map(({ length }) => length));
  return Array.from({ length: longest }, (_, index) =>
    lists.flatMap((list) => list.slice(index, index + 1)),
  ).flat();
}

/**
 * The places that earlier tests of the subject asked about least come first. Within one of them so
 * does a passage that was not used yet, or the second flashcard of a topic would never be asked.
 */
export function leastAsked(
  passages: readonly Passage[],
  tests: readonly OpenTest[],
): readonly Passage[] {
  const places = new Map<string, number>();
  const references = new Map<string, number>();
  for (const { question } of tests.flatMap(({ answers }) => answers)) {
    places.set(question.about, (places.get(question.about) ?? 0) + 1);
    references.set(question.reference, (references.get(question.reference) ?? 0) + 1);
  }
  return passages
    .map((passage) => ({
      passage,
      asked: places.get(passage.about) ?? 0,
      used: references.get(referenceOf(passage.text)) ?? 0,
    }))
    .sort((a, b) => a.asked - b.asked || a.used - b.used)
    .map(({ passage }) => passage);
}
