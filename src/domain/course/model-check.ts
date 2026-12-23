import { addedNumbers, checkDetails, type Detail, detailsOf } from './map-details';
import { type MapNote, type NoteProblem, noteProblems } from './map-note';
import { inSentences, type KeyedPart, type MapRequestParts } from './model-material';
import { joinedPlaces, mergeTopics, sameInBoth } from './model-merge';
import type { MapContent, ModelTopic } from './model-reply';
import { isSamePlace, type MaterialPart } from './place';

/** One request with what the answer to it is checked against. */
export interface MapWork {
  readonly parts: MapRequestParts;
  /** The map from the requests before this one. */
  readonly earlier: MapContent;
}

/** How many words of a line must be on the map, because a model rewords. Its numbers must all be. */
export const MODEL_SHARE = 0.6;

const PROBLEMS: Readonly<Record<NoteProblem, string>> = {
  'slide-title': 'the title is the number of a slide or page; name what it says',
  'no-note': 'the note is empty in "pl" or "en"; explain the title, or name the topics below it',
  'repeats-title': 'the note only repeats the title; explain it with what the material says',
  'cut-off': 'the note stops in the middle; write the whole list or sentence',
  'no-source': '"source" is empty; list the keys of the parts it comes from',
};

/** Everything in the answers to a request that breaks docs/map-spec.md, in words for the model. */
export function mistakesOf(work: MapWork, draft: MapContent): readonly string[] {
  const { parts, earlier } = work;
  const topics = withPlacesOfChildren(mergeTopics(earlier.topics, draft.topics));
  const own = ownTopics(topics, draft);
  const topicIds = new Set(topics.map(({ id }) => id));
  const lost = new Set(lostTopics(topics));
  const hasOwnNumbers = numberCheck(work, draft);
  const about = ({ id }: Pick<ModelTopic, 'id'>, problem: string) => `topic "${id}": ${problem}`;
  return [
    ...own.flatMap((topic) => [
      ...(['pl', 'en'] as const)
        .filter((locale) => topic.title[locale] === '')
        .map((locale) => about(topic, `"title.${locale}" is empty`)),
      ...noteProblems(asNote(topic)).map((problem) => about(topic, PROBLEMS[problem])),
      ...(lost.has(topic)
        ? [about(topic, `"parentId" is "${topic.parentId}", which leads to no main topic`)]
        : []),
    ]),
    ...addedNumbers(knownTo(work), draft.topics.map(asNote)).map(({ note, number }) =>
      about(note, `the number ${number} is not in the material; write only what the material says`),
    ),
    ...[
      ...draft.flashcards.map(({ question, answer }) => [question.pl, answer.pl]),
      ...draft.terms.map(({ term, definition }) => [term.pl, definition.pl]),
    ]
      .filter((texts) => !hasOwnNumbers(texts.join('\n')))
      .map(([name]) => `"${name}" has a number that is not in the material`),
    ...[...draft.flashcards, ...draft.terms, ...draft.exercises]
      .filter(({ topicId }) => !topicIds.has(topicId))
      .map(({ topicId }) => `"topicId" is "${topicId}", but there is no such topic`),
    ...missingDetails(parts, topics, draft).map(
      ({ text, place }) =>
        `missing from the map, [${parts.find((part) => isSamePlace(part.place, place))?.key}]: "${text}"`,
    ),
  ];
}

function ownTopics(
  topics: readonly ModelTopic[],
  draft: Pick<MapContent, 'topics'>,
): readonly ModelTopic[] {
  const ids = new Set(draft.topics.map(({ id }) => id));
  return topics.filter(({ id }) => ids.has(id));
}

export function asNote(topic: ModelTopic): MapNote {
  return { ...topic, children: [] };
}

/** Tells whether every number of a text from the draft comes from the material. */
export function numberCheck(work: MapWork, draft: MapContent): (text: string) => boolean {
  const { topics, flashcards, terms } = draft;
  const all = [
    ...topics.flatMap(({ title, note }) => [title, note]),
    ...flashcards.flatMap(({ question, answer }) => [question, answer]),
    ...terms.flatMap(({ term, definition }) => [term, definition]),
  ];
  // Reads the material only once, because it can be long.
  const added = addedNumbers(
    knownTo(work),
    all.flatMap(({ pl, en }) => [textNote(pl), textNote(en)]),
  );
  const foreign = new Set(added.map(({ number }) => number));
  return (text) => addedNumbers([], [textNote(text)]).every(({ number }) => !foreign.has(number));
}

function textNote(text: string): MapNote {
  return { id: '', title: sameInBoth(''), note: sameInBoth(text), places: [], children: [] };
}

/** The model also sees the titles from before, so their numbers are not new. */
function knownTo({ parts, earlier }: MapWork): readonly MaterialPart[] {
  const text = earlier.topics.map(({ title }) => title.pl).join('\n');
  return [...parts, ...parts.slice(0, 1).map(({ place }) => ({ place, title: null, text }))];
}

/** A topic that only groups others comes from where they come from. */
export function withPlacesOfChildren(topics: readonly ModelTopic[]): readonly ModelTopic[] {
  const children = childrenOf(topics);
  const placesOf = (topic: ModelTopic, above: readonly string[]): ModelTopic['places'] => {
    if (topic.places.length > 0 || above.includes(topic.id)) return topic.places;
    const below = children.get(topic.id) ?? [];
    return joinedPlaces(below.flatMap((child) => placesOf(child, [...above, topic.id])));
  };
  return topics.map((topic) =>
    topic.places.length > 0 ? topic : { ...topic, places: placesOf(topic, []) },
  );
}

export function childrenOf(
  topics: readonly ModelTopic[],
): ReadonlyMap<string | null, readonly ModelTopic[]> {
  const children = new Map<string | null, ModelTopic[]>();
  for (const topic of topics) {
    const siblings = children.get(topic.parentId);
    if (siblings === undefined) children.set(topic.parentId, [topic]);
    else siblings.push(topic);
  }
  return children;
}

/** Topics whose parent does not exist, and those that are below themselves. */
export function lostTopics(topics: readonly ModelTopic[]): readonly ModelTopic[] {
  const children = childrenOf(topics);
  const found = new Set<ModelTopic>(children.get(null));
  for (const { id } of found) for (const child of children.get(id) ?? []) found.add(child);
  return topics.filter((topic) => !found.has(topic));
}

export interface MissingDetail extends Detail {
  /** The topic with its place that shares most with it. */
  readonly nearestId: string | null;
}

export function missingDetails(
  parts: MapRequestParts,
  topics: readonly ModelTopic[],
  draft: Pick<MapContent, 'topics'>,
): readonly MissingDetail[] {
  const merged = new Map(topics.map((topic) => [topic.id, topic]));
  // The new notes only, because the words of earlier ones could hide that a line is missing.
  const notes = draft.topics.flatMap(({ id, note }) => {
    const topic = merged.get(id);
    return topic === undefined ? [] : [asNote({ ...topic, note })];
  });
  return parts.flatMap((part) => missingFrom(part, notes));
}

function missingFrom(part: KeyedPart, notes: readonly MapNote[]): readonly MissingDetail[] {
  const sentences = inSentences(part);
  const check = (material: MaterialPart) =>
    checkDetails([material], notes, MODEL_SHARE).flatMap(({ holder, nearest, text, place }) =>
      holder === null ? [{ text, place, nearestId: nearest?.id ?? null }] : [],
    );
  const all = detailsOf([sentences]).map(({ text }) => text);
  const missing = new Map(check(sentences).map((detail) => [detail.text, detail]));
  for (const line of check(part)) {
    if (all.includes(line.text)) continue;
    // A line of several sentences is here already, as those of them that are missing.
    if ([...missing.keys()].some((sentence) => line.text.includes(sentence))) continue;
    // A line that a PDF broke in the middle of a sentence means nothing by itself.
    const text = all.find((sentence) => sentence.includes(line.text)) ?? line.text;
    if (!missing.has(text)) missing.set(text, { ...line, text });
  }
  return [...missing.values()];
}
