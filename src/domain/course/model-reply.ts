import {
  type Decoder,
  decode,
  isRecord,
  list,
  nullable,
  object,
  optional,
  type Problem,
  string,
} from '../decoding/decoder';
import { readObject } from '../decoding/json';
import { checkStudySet } from '../kb-intake/check-study-set';
import { describeFinding, describeProblem } from '../kb-intake/repair';
import type { ChunkExercise, ChunkFlashcard, ChunkTerm } from '../kb-intake/reply';
import { toSlug } from '../kb-intake/slug';
import { localized, subject } from '../knowledge/decode-subject';
import type { LocalizedText, SourceRef } from '../knowledge/subject';
import type { MapRequestParts } from './model-material';
import type { Place } from './place';

/** A node as the model gives it. A text is empty when the model left it out. */
export interface ModelTopic {
  readonly id: string;
  readonly parentId: string | null;
  readonly title: LocalizedText;
  readonly note: LocalizedText;
  readonly places: readonly Place[];
}

export interface MapContent {
  readonly description: LocalizedText | null;
  readonly topics: readonly ModelTopic[];
  readonly flashcards: readonly ChunkFlashcard[];
  readonly terms: readonly ChunkTerm[];
  readonly exercises: readonly ChunkExercise[];
}

export const EMPTY_CONTENT: MapContent = {
  description: null,
  topics: [],
  flashcards: [],
  terms: [],
  exercises: [],
};

export interface MapReply {
  readonly content: MapContent;
  /** What is wrong with the answer, in words for the model. */
  readonly mistakes: readonly string[];
}

/** Names only the maker. The place of a node says where it is from. */
export const MODEL_SOURCE: SourceRef = {
  type: 'own-words',
  note: "Made by a model from the student's own files.",
};

const id: Decoder<string> = (value, path, problems) => {
  const text = string()(value, path, problems);
  if (text === undefined) return undefined;
  const slug = toSlug(text);
  if (slug !== '') return slug;
  problems.push({ path, code: 'bad-format' });
  return undefined;
};

const texts: Decoder<LocalizedText> = (value, path, problems) => {
  const fields = object<Partial<LocalizedText>>({
    pl: optional(string()),
    en: optional(string()),
  })(value, path, problems);
  return fields && { pl: fields.pl ?? '', en: fields.en ?? '' };
};

interface WrittenTopic extends Omit<ModelTopic, 'places'> {
  readonly source?: readonly string[];
}

const topic = object<WrittenTopic>({
  id,
  parentId: nullable(id),
  title: texts,
  note: texts,
  source: optional(list(string())),
});
const flashcard = object<ChunkFlashcard>({ topicId: id, question: localized, answer: localized });
const term = object<ChunkTerm>({ id, topicId: id, term: localized, definition: localized });

/**
 * Reads each item by itself, so one mistake does not cost the rest of a long answer. Null when the
 * answer is no JSON object.
 */
export function parseMapReply(
  answer: string,
  parts: MapRequestParts,
  allowsExercises: boolean,
): MapReply | null {
  const data = readObject(answer);
  if (!isRecord(data)) return null;
  const mistakes: string[] = [];
  const itemsOf = <T>(name: string, decoder: Decoder<T>): readonly T[] => {
    const items: unknown = data[name] ?? [];
    if (!Array.isArray(items)) {
      mistakes.push(describeProblem({ path: name, code: 'wrong-type' }));
      return [];
    }
    return items.flatMap((item: unknown, index) => {
      const problems: Problem[] = [];
      const value = decoder(item, `${name}[${index}]`, problems);
      // A field that the shape does not have hurts nobody.
      if (value !== undefined) return [value];
      const real = problems.filter(({ code }) => code !== 'unknown-field');
      mistakes.push(...real.map(describeProblem));
      return [];
    });
  };

  const places = new Map(parts.map(({ key, place }) => [key, place]));
  const topics = itemsOf('topics', topic).map(({ source = [], ...written }): ModelTopic => {
    const keys = source.map((key) => key.toUpperCase().replace(/[^A-Z0-9-]/g, ''));
    const unknown = source.filter((_, index) => !places.has(keys[index] ?? ''));
    if (unknown.length > 0) {
      const known = [...places.keys()].join(', ');
      mistakes.push(
        `topic "${written.id}": "source" has ${unknown.map((key) => `"${key}"`).join(', ')}, but the keys are ${known}`,
      );
    }
    return {
      ...written,
      title: inBoth(written.title, (text) => withoutKeys(text, places).replace(/\s+/g, ' ').trim()),
      note: inBoth(written.note, (text) => tidy(withoutKeys(text, places))),
      places: [...new Set(keys)].flatMap((key) => places.get(key) ?? []),
    };
  });
  const description = decode(localized, data.description);
  return {
    content: {
      description: description.ok ? description.value : null,
      topics,
      flashcards: itemsOf('flashcards', flashcard),
      terms: itemsOf('terms', term),
      exercises: allowsExercises ? readExercises(data.exercises, mistakes) : [],
    },
    mistakes,
  };
}

export function inBoth(text: LocalizedText, change: (text: string) => string): LocalizedText {
  return { pl: change(text.pl), en: change(text.en) };
}

function withoutKeys(text: string, places: ReadonlyMap<string, Place>): string {
  return text.replace(/[ \t]*\[([A-Z0-9-]{2,12})\]/g, (mark, key: string) =>
    places.has(key) ? '' : mark,
  );
}

function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const NAME: LocalizedText = { pl: 'Mapa', en: 'Map' };

/** Only exercises that the app can calculate, by the rules of the knowledge base. */
function readExercises(items: unknown, mistakes: string[]): readonly ChunkExercise[] {
  if (!Array.isArray(items)) return [];
  return items.filter(isRecord).flatMap((item): readonly ChunkExercise[] => {
    const [exerciseId = '', topicId = ''] = [item.id, item.topicId].map((value) =>
      typeof value === 'string' ? toSlug(value) : '',
    );
    const topicText = { title: NAME, summary: NAME, body: NAME };
    const found = decode(subject, {
      id: 'map',
      title: NAME,
      description: NAME,
      mindMap: { nodes: [{ id: topicId, label: NAME, parentId: null, topicId }] },
      topics: [{ id: topicId, ...topicText, glossaryIds: [], sourceRef: MODEL_SOURCE }],
      glossary: [],
      exercises: [{ ...item, id: exerciseId, topicId, sourceRef: MODEL_SOURCE }],
    });
    if (!found.ok) {
      const own = found.problems.filter(({ path }) => path.startsWith('exercises'));
      mistakes.push(
        ...own.map(({ path, code }) =>
          describeProblem({
            path: path.replace(/^exercises\[0\]/, `exercise "${exerciseId}"`),
            code,
          }),
        ),
      );
      return [];
    }
    // The map stays on this device, so only the shape and the formula matter.
    const { findings } = checkStudySet({ subject: found.value, flashcards: [] });
    const broken = findings.filter(({ gate }) => gate <= 2);
    mistakes.push(...broken.map(describeFinding));
    return broken.length > 0
      ? []
      : found.value.exercises.map(({ sourceRef: _, ...exercise }) => exercise);
  });
}
