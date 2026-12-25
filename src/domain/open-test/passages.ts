import { hasText } from '../course/sections';
import type { StudySubject } from '../kb-intake/study-set';
import type { Locale } from '../tutor/words';
import type { OpenTest } from './open-test';
import { referenceOf } from './reference';
import { type Stems, stemsOf } from './same-answer';

/** A piece of the material that one question can ask about. */
export interface Passage {
  readonly about: string;
  /** The title above, which often names the case that a short title leaves out. */
  readonly within?: string;
  readonly kind: 'topic' | 'term';
  readonly text: string;
  readonly terms: readonly string[];
  /** Set when the material brings a question of its own, as a flashcard does. */
  readonly question: string | null;
}

/**
 * Every different piece of the material once. Takes turns between the sources and kinds, and comes
 * back to a place only after all the others.
 */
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
  return withoutCopies(inTurns)
    .map((passage) => {
      const round = met.get(passage.about) ?? 0;
      met.set(passage.about, round + 1);
      return { passage, round };
    })
    .sort((a, b) => a.round - b.round)
    .map(({ passage }) => passage);
}

/** Two topics of a subject can hold the same file. */
function withoutCopies(passages: readonly Passage[]): readonly Passage[] {
  const met = new Set<string>();
  return passages.filter(({ about, question, text }) => {
    const key = JSON.stringify([about, question, text]);
    if (met.has(key)) return false;
    met.add(key);
    return true;
  });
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

function topicPassages({ mindMap, topics, glossary }: StudySubject, locale: Locale): Passage[] {
  const labels = new Map(mindMap.nodes.map(({ id, label }) => [id, label[locale]]));
  const above = new Map(
    mindMap.nodes.map(({ topicId, parentId }) => [topicId, labels.get(parentId ?? '')]),
  );
  return topics
    .filter(({ body }) => saysSomething(body[locale]))
    .map(({ id, title, body, glossaryIds }) => ({
      about: title[locale],
      ...withinOf(above.get(id)),
      kind: 'topic',
      text: body[locale],
      terms: glossary.filter(({ id }) => glossaryIds.includes(id)).map(({ term }) => term[locale]),
      question: null,
    }));
}

const withinOf = (parent: string | undefined) => (parent === undefined ? {} : { within: parent });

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
 * What earlier tests of the subject, newest first, asked about least comes first, or a test with the
 * most questions would hide the rest of the material for good. Among equals so does the place that
 * was asked about least.
 */
export function leastAsked(
  passages: readonly Passage[],
  tests: readonly OpenTest[],
): readonly Passage[] {
  const counted = passages.map((passage) => ({
    passage,
    reference: referenceOf(passage.text),
    stems: stemsOf(passage.text),
    used: 0,
  }));
  const places = new Map<string, typeof counted>();
  for (const item of counted) {
    const place = places.get(item.passage.about);
    if (place === undefined) places.set(item.passage.about, [item]);
    else place.push(item);
  }
  const byUse = (a: { used: number }, b: { used: number }) => a.used - b.used;
  for (const { question } of tests.toReversed().flatMap(({ answers }) => answers)) {
    const place = places.get(question.about) ?? [];
    const own = place.find(
      ({ passage, reference }) =>
        reference === question.reference &&
        (passage.question === null || passage.question === question.text),
    );
    // Older tests made on the device quote the sentence that they asked about, which can end with "…".
    const quoted = question.reference.replace(/…$/, '');
    const source = place.filter(({ passage }) => passage.text.includes(quoted)).toSorted(byUse)[0];
    // A model writes a reference of its own, so the passage that shares most of its words was asked.
    const said = [...stemsOf(`${question.text}\n${question.reference}`)];
    const shared = ({ stems }: { stems: Stems }) => said.filter((stem) => stems.has(stem)).length;
    const asked =
      own ?? source ?? place.toSorted((a, b) => shared(b) - shared(a) || byUse(a, b))[0];
    if (asked !== undefined) asked.used += 1;
  }
  const askedAbout = new Map(
    [...places].map(([about, place]) => [about, place.reduce((sum, { used }) => sum + used, 0)]),
  );
  return counted
    .map((item) => ({ ...item, asked: askedAbout.get(item.passage.about) ?? 0 }))
    .sort((a, b) => a.used - b.used || a.asked - b.asked)
    .map(({ passage }) => passage);
}
