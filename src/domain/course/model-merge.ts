import { freeId } from '../kb-intake/slug';
import { fold } from '../knowledge/fold';
import type { LocalizedText } from '../knowledge/subject';
import type { MapContent, ModelTopic } from './model-reply';
import { isSamePlace, type Place } from './place';

/**
 * The answers to one request so far, with a later one in front: a topic, term, exercise or question
 * that comes again replaces the earlier version. `earlier` is the map from the requests before.
 */
export function withReply(draft: MapContent, reply: MapContent, earlier: MapContent): MapContent {
  const own = withFreeIds(reply, draft, earlier);
  return {
    description: draft.description ?? own.description,
    topics: replaced(draft.topics, own.topics, ({ id }) => id),
    flashcards: replaced(draft.flashcards, own.flashcards, ({ question }) => fold(question.pl)),
    terms: replaced(draft.terms, own.terms, ({ id }) => id),
    exercises: replaced(draft.exercises, own.exercises, ({ id }) => id),
  };
}

function replaced<T>(before: readonly T[], after: readonly T[], keyOf: (item: T) => string): T[] {
  return [...new Map([...before, ...after].map((item) => [keyOf(item), item])).values()];
}

/** A model may give a new topic an id that another topic has. The title tells the two apart. */
function withFreeIds(reply: MapContent, draft: MapContent, earlier: MapContent): MapContent {
  const ownIds = new Set(draft.topics.map(({ id }) => id));
  const known = new Map(earlier.topics.map((topic) => [topic.id, topic]));
  const topics = new Map<string, ModelTopic>();
  const newIds = new Map<string, string>();
  const idOf = (id: string) => newIds.get(id) ?? id;
  const isTaken = (id: string) => ownIds.has(id) || known.has(id) || topics.has(id);
  for (const topic of reply.topics) {
    const holder = topics.get(topic.id) ?? (ownIds.has(topic.id) ? undefined : known.get(topic.id));
    const isOther =
      holder !== undefined &&
      topic.title.pl !== '' &&
      fold(holder.title.pl) !== fold(topic.title.pl);
    const id = isOther ? freeId(topic.id, isTaken) : topic.id;
    const parentId = topic.parentId === null ? null : idOf(topic.parentId);
    newIds.set(topic.id, id);
    const same = topics.get(id);
    topics.set(id, same === undefined ? { ...topic, id, parentId } : withMore(same, topic));
  }
  const renamed = <T extends { readonly topicId: string }>(items: readonly T[]) =>
    items.map((item) => ({ ...item, topicId: idOf(item.topicId) }));
  return {
    ...reply,
    topics: [...topics.values()],
    flashcards: renamed(reply.flashcards),
    terms: renamed(reply.terms),
    exercises: renamed(reply.exercises),
  };
}

/** The topics from before keep their title and parent, and get what the new ones add. */
export function mergeTopics(
  earlier: readonly ModelTopic[],
  added: readonly ModelTopic[],
): readonly ModelTopic[] {
  const topics = new Map(earlier.map((topic) => [topic.id, topic]));
  for (const topic of added) {
    const known = topics.get(topic.id);
    topics.set(topic.id, known === undefined ? topic : withMore(known, topic));
  }
  return [...topics.values()];
}

export function withMore(
  topic: ModelTopic,
  { note, places }: Pick<ModelTopic, 'note' | 'places'>,
): ModelTopic {
  return {
    ...topic,
    note: { pl: joined(topic.note.pl, note.pl), en: joined(topic.note.en, note.en) },
    places: joinedPlaces([...topic.places, ...places]),
  };
}

function joined(before: string, added: string): string {
  const known = new Set(before.split(/\n\s*\n/));
  const fresh = added.split(/\n\s*\n/).filter((paragraph) => !known.has(paragraph));
  return [before, ...fresh].filter((text) => text !== '').join('\n\n');
}

export function joinedPlaces(places: readonly Place[]): readonly Place[] {
  return places.filter(
    (place, index) => places.findIndex((other) => isSamePlace(place, other)) === index,
  );
}

export const sameInBoth = (text: string): LocalizedText => ({ pl: text, en: text });
