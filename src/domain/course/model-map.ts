import { hash } from '../exercises/task';
import { freeId } from '../kb-intake/slug';
import type { Flashcard, StudySet } from '../kb-intake/study-set';
import type { Exercise, GlossaryTerm, LocalizedText } from '../knowledge/subject';
import { type MapNote, toStudySet } from './map-note';
import { childrenOf } from './model-check';
import { type MapContent, MODEL_SOURCE } from './model-reply';
import type { CourseTopic } from './topic';

export function toModelMap(topic: CourseTopic, content: MapContent, now: number): StudySet {
  const children = childrenOf(content.topics);
  const notesBelow = (parentId: string | null): readonly MapNote[] =>
    (children.get(parentId) ?? []).map(({ id, title, note, places }) => ({
      id,
      title,
      note,
      places,
      children: notesBelow(id),
    }));
  const branches = notesBelow(null);

  const sourceRef = MODEL_SOURCE;
  const glossary = new Map<string, GlossaryTerm>();
  const glossaryIds = new Map<string, Set<string>>();
  for (const { id, topicId, term, definition } of content.terms) {
    if (!glossary.has(id)) glossary.set(id, { id, term, definition, sourceRef });
    glossaryIds.set(topicId, (glossaryIds.get(topicId) ?? new Set()).add(id));
  }
  const exercises = new Map<string, Exercise>();
  for (const exercise of content.exercises) {
    const id = freeId(exercise.id, (candidate) => exercises.has(candidate));
    exercises.set(id, { ...exercise, id, sourceRef });
  }
  const flashcards = new Map<string, Flashcard>();
  for (const { topicId, question, answer } of content.flashcards) {
    const id = flashcardId(question);
    if (!flashcards.has(id)) flashcards.set(id, { id, topicId, question, answer, sourceRef });
  }
  return toStudySet(
    topic,
    { places: [], note: null, children: branches },
    {
      description: content.description ?? describe(branches),
      sourceRef,
      glossary: [...glossary.values()],
      glossaryIds: new Map([...glossaryIds].map(([id, terms]) => [id, [...terms]])),
      exercises: [...exercises.values()],
      flashcards: [...flashcards.values()],
    },
    now,
  );
}

function describe(branches: readonly MapNote[]): LocalizedText {
  const names = (locale: 'pl' | 'en') => branches.map(({ title }) => title[locale]).join('; ');
  return { pl: `Obejmuje: ${names('pl')}.`, en: `Covers: ${names('en')}.` };
}

/** Follows from the question, so progress on it survives when the map is made again. */
function flashcardId({ pl, en }: LocalizedText): string {
  return [`${pl}\n${en}`, `${en}\n${pl}`]
    .map((text) => (hash(text) >>> 0).toString(16).padStart(8, '0'))
    .join('');
}
