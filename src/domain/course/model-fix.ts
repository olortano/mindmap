import { freeId, toSlug } from '../kb-intake/slug';
import type { LocalizedText } from '../knowledge/subject';
import type { Detail } from './map-details';
import { noteProblems } from './map-note';
import {
  childrenOf,
  lostTopics,
  type MapWork,
  type MissingDetail,
  missingDetails,
  numberCheck,
  withPlacesOfChildren,
} from './model-check';
import type { MapRequestParts } from './model-material';
import { joinedPlaces, mergeTopics, sameInBoth, withMore } from './model-merge';
import { inBoth, type MapContent, type ModelTopic } from './model-reply';
import { isSamePlace, type Place } from './place';
import { hasText, sentenceEnds, withoutMarkup } from './sections';

export interface FinishedRequest {
  readonly content: MapContent;
  /** The lines that the model left out. They are on the map in the words of the material. */
  readonly quoted: readonly Detail[];
}

/**
 * Adds the answers to a request to the map, and corrects what the model did not: after this the map
 * holds every line of the request and no node breaks a rule. Null when there is no node at all.
 */
export function finishRequest(work: MapWork, draft: MapContent): FinishedRequest | null {
  const { earlier, parts } = work;
  const hasOwnNumbers = numberCheck(work, draft);
  const fixed = draft.topics.flatMap((topic) => {
    const isKnown = earlier.topics.some(({ id }) => id === topic.id);
    const written = withoutMistakes(topic, hasOwnNumbers, parts);
    return written.title.pl === '' && !isKnown ? [] : [written];
  });
  let topics = mergeTopics(earlier.topics, fixed);
  const lost = new Set(lostTopics(topics));
  topics = withPlacesOfChildren(
    topics.map((topic) => (lost.has(topic) ? { ...topic, parentId: null } : topic)),
  ).map((topic) =>
    topic.places.length > 0
      ? topic
      : { ...topic, places: joinedPlaces(parts.map(({ place }) => place)) },
  );
  if (topics.length === 0) return null;

  const quoted: Detail[] = [];
  const touched = new Set(fixed.map(({ id }) => id));
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const own = round === 0 ? fixed : topics.filter(({ id }) => touched.has(id));
    const missing = missingDetails(parts, topics, { topics: own });
    if (missing.length === 0) break;
    const added = withQuotes(work, topics, missing);
    topics = added.topics;
    for (const id of added.changed) touched.add(id);
    quoted.push(...missing.map(({ text, place }) => ({ text, place })));
  }

  const explained = withNotes(topics, touched);
  if (explained === null) return null;
  const { movedTo } = explained;
  const isOwn = (texts: readonly LocalizedText[]) =>
    texts.every(({ pl, en }) => hasOwnNumbers(`${pl}\n${en}`));
  const topicIds = new Set(explained.topics.map(({ id }) => id));
  const all = <T extends { readonly topicId: string }>(before: readonly T[], added: readonly T[]) =>
    [...before, ...added]
      .map((item) => ({ ...item, topicId: movedTo.get(item.topicId) ?? item.topicId }))
      .filter(({ topicId }) => topicIds.has(topicId));
  return {
    content: {
      description: earlier.description ?? draft.description,
      topics: explained.topics,
      flashcards: all(
        earlier.flashcards,
        draft.flashcards.filter(({ question, answer }) => isOwn([question, answer])),
      ),
      terms: all(
        earlier.terms,
        draft.terms.filter(({ term, definition }) => isOwn([term, definition])),
      ),
      exercises: all(earlier.exercises, draft.exercises),
    },
    quoted,
  };
}

/** The first adds what is missing. The next ones only matter for lines that share their words. */
const MAX_ROUNDS = 3;

const SLIDE_PREFIX =
  /^\W*(?:slajdy?|slides?|strony?|pages?)\s*(?:nr\.?\s*)?\d+(?:\s*(?:[-–—,]|i|and|do|to)\s*\d+)*\s*[:.)–—-]?\s*/i;
/** "… – Slajd 8: Proces SEO", the other end of a range. */
const SLIDE_RANGE = /\s*[-–—]\s*(?:slajd|slide|strona|page)\s*\d+\s*:?\s*/gi;
const OPEN_END = /(?:\s*(?:…|\[…\]|\.{3,})|;\s*\d{1,3}\.)$/;

function withoutMistakes(
  topic: ModelTopic,
  isOwn: (text: string) => boolean,
  parts: MapRequestParts,
): ModelTopic {
  const note = inBoth(filled(topic.note), (text) =>
    closed(
      text
        .split('\n')
        .map((line) => ({ line, kept: sentencesOf(line).filter(isOwn).join('').trimEnd() }))
        .filter(({ line, kept }) => line === '' || hasText(kept))
        .map(({ kept }) => kept)
        .join('\n')
        .trim(),
    ),
  );
  const named = inBoth(filled(topic.title), nameOf);
  if (named.pl !== '' && named.en !== '' && isOwn(`${named.pl}\n${named.en}`)) {
    return { ...topic, title: named, note };
  }
  const lines = (text: string) => text.split('\n').map((line) => nameOf(withoutMarkup(line)));
  const part = parts.find(({ place }) => topic.places.some((other) => isSamePlace(place, other)));
  // Only a slide or a page starts with its own title.
  const first = part === undefined || part.place.kind === 'file' ? [] : lines(part.text);
  const names = [part?.title ?? '', ...first, ...lines(note.pl.replace(/^- /, ''))];
  return { ...topic, title: sameInBoth(names.find(hasText) ?? ''), note };
}

function filled({ pl, en }: LocalizedText): LocalizedText {
  return { pl: pl || en, en: en || pl };
}

function nameOf(title: string): string {
  let name = title;
  while (SLIDE_PREFIX.test(name)) name = name.replace(SLIDE_PREFIX, '');
  return name === title ? title : name.replace(SLIDE_RANGE, ' – ').trim();
}

function sentencesOf(line: string): readonly string[] {
  const cuts = [0, ...sentenceEnds(line), line.length];
  return cuts.slice(1).map((end, index) => line.slice(cuts[index], end));
}

/** Without the start of something that the model did not finish. */
function closed(text: string): string {
  let rest = text;
  while (OPEN_END.test(rest)) rest = rest.replace(OPEN_END, '').trimEnd();
  return rest;
}

/** The material may end like that on purpose, and then its last number stays. */
function quotedEnd(text: string): string {
  return text.replace(/(?:\s*(?:…|\[…\]|\.{3,}))+$/, '').replace(/(;\s*\d{1,3})\.$/, '$1');
}

function withLines(topic: ModelTopic, lines: readonly string[], places: readonly Place[]) {
  const text = quotedEnd(lines.join('\n'));
  return withMore(topic, { note: sameInBoth(text), places });
}

interface Quoted {
  readonly topics: readonly ModelTopic[];
  readonly changed: readonly string[];
}

/** Word for word into the topic from the same place that shares most with a line, or into a new one. */
function withQuotes(
  { parts }: MapWork,
  before: readonly ModelTopic[],
  missing: readonly MissingDetail[],
): Quoted {
  const topics = new Map(before.map((topic) => [topic.id, topic]));
  const changed = new Set<string>();
  const add = (topic: ModelTopic, lines: readonly string[], places: readonly Place[]) => {
    topics.set(topic.id, withLines(topic, lines, places));
    changed.add(topic.id);
  };
  const ofTopic = new Map<string, string[]>();
  const ofPlace = new Map<string, MissingDetail[]>();
  for (const detail of missing) {
    const { nearestId, place, text } = detail;
    if (nearestId !== null) ofTopic.set(nearestId, [...(ofTopic.get(nearestId) ?? []), text]);
    else {
      const key = parts.find((part) => isSamePlace(part.place, place))?.key ?? '';
      ofPlace.set(key, [...(ofPlace.get(key) ?? []), detail]);
    }
  }
  for (const [id, lines] of ofTopic) {
    const topic = topics.get(id);
    if (topic !== undefined) add(topic, lines, []);
  }
  for (const details of ofPlace.values()) {
    const [first] = details;
    if (first === undefined) continue;
    const { place } = first;
    const neighbour = nearestTo(place, [...topics.values()]);
    const lines = details.map(({ text }) => text);
    const title = lines.find((line) => /\p{L}/u.test(line) && nameOf(line) === line);
    const rest = lines.filter((line) => line !== title);
    if (title === undefined || rest.length === 0) {
      if (neighbour !== undefined) add(neighbour, lines, [place]);
      continue;
    }
    const id = freeId(toSlug(title) || 'topic', (candidate) => topics.has(candidate));
    const parentId = neighbour?.parentId ?? null;
    add(
      { id, parentId, title: sameInBoth(title), note: sameInBoth(''), places: [place] },
      rest,
      [],
    );
  }
  return { topics: [...topics.values()], changed: [...changed] };
}

function nearestTo(place: Place, topics: readonly ModelTopic[]): ModelTopic | undefined {
  const distanceTo = (other: Place) => {
    if (other.file !== place.file) return Number.MAX_SAFE_INTEGER;
    return place.kind === 'file' || other.kind === 'file'
      ? 0
      : Math.abs(other.number - place.number);
  };
  const distanceOf = ({ places }: ModelTopic) => Math.min(...places.map(distanceTo));
  return topics.toSorted((a, b) => distanceOf(a) - distanceOf(b))[0];
}

type Locale = keyof LocalizedText;

/** Empty when the note says nothing more than the title. */
function ownNote({ title, note }: ModelTopic, locale: Locale): string {
  const [name, text] = [sameInBoth(title[locale]), sameInBoth(note[locale])];
  const problems = noteProblems({ id: '', title: name, note: text, places: [], children: [] });
  return problems.includes('repeats-title') ? '' : note[locale];
}

const isEmpty = (topic: ModelTopic) => ownNote(topic, 'pl') === '' || ownNote(topic, 'en') === '';

interface Explained {
  readonly topics: readonly ModelTopic[];
  /** Topics that became a line in the note of another one. */
  readonly movedTo: ReadonlyMap<string, string>;
}

/**
 * Gives a note to every topic of `ids` that has none. A topic with others below it names them. One
 * without them says everything in its title, so the title goes into the note of its parent.
 */
function withNotes(before: readonly ModelTopic[], ids: ReadonlySet<string>): Explained | null {
  const topics = new Map(before.map((topic) => [topic.id, topic]));
  const movedTo = new Map<string, string>();
  const childrenIn = (id: string) => childrenOf([...topics.values()]).get(id) ?? [];

  // The last ones first, because a topic comes after its parent.
  for (const id of [...ids].toReversed()) {
    const topic = topics.get(id);
    if (topic === undefined || !isEmpty(topic) || childrenIn(id).length > 0) continue;
    const others = [...topics.values()].filter((other) => other !== topic);
    const target = topics.get(topic.parentId ?? '') ?? nearestToAny(topic.places, others);
    if (target === undefined) return null;
    const said = (locale: Locale) =>
      quotedEnd([topic.title[locale], ownNote(topic, locale)].join('\n').trim());
    const note = { pl: said('pl'), en: said('en') };
    topics.set(target.id, withMore(target, { note, places: topic.places }));
    topics.delete(id);
    for (const [from, to] of movedTo) if (to === id) movedTo.set(from, target.id);
    movedTo.set(id, target.id);
  }
  for (const id of ids) {
    const topic = topics.get(id);
    if (topic === undefined || !isEmpty(topic)) continue;
    const names = childrenIn(id).map(({ title }) => title);
    topics.set(id, {
      ...topic,
      note: {
        pl: ownNote(topic, 'pl') || quotedEnd(`Obejmuje: ${names.map(({ pl }) => pl).join('; ')}.`),
        en: ownNote(topic, 'en') || quotedEnd(`Covers: ${names.map(({ en }) => en).join('; ')}.`),
      },
    });
  }
  return { topics: [...topics.values()], movedTo };
}

function nearestToAny(
  [place]: readonly Place[],
  topics: readonly ModelTopic[],
): ModelTopic | undefined {
  return place === undefined ? topics[0] : nearestTo(place, topics);
}
