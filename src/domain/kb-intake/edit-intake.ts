import type { Unfinished } from '../kb-contrib/draft';
import { branchOf, outlineOf } from '../knowledge/outline';
import type {
  Exercise,
  ExerciseParameter,
  GlossaryTerm,
  Subject,
  Topic,
} from '../knowledge/subject';
import { type IntakeDraft, newDraft, type UnfinishedSet } from './intake-draft';
import { freeSubjectId } from './slug';
import type { Flashcard } from './study-set';

// Every function returns the changed set, and `editDraft` turns it into the next version of the draft.

export type IntakeItemKind = 'topic' | 'flashcard' | 'term' | 'exercise';

/** Gives a slug that no item had before: progress on a deleted flashcard must not find a new one. */
export type NewId = (kind: IntakeItemKind) => string;

type UnfinishedExercise = Unfinished<Exercise>;
type UnfinishedParameter = Unfinished<ExerciseParameter>;

export type SubjectChange = Partial<Pick<Subject, 'title' | 'description'>>;
export type TopicChange = Partial<Pick<Topic, 'title' | 'summary' | 'body' | 'sourceRef'>>;
export type FlashcardChange = Partial<Omit<Flashcard, 'id'>>;
export type TermChange = Partial<Omit<GlossaryTerm, 'id'>>;
export type ExerciseChange = Partial<Omit<UnfinishedExercise, 'id' | 'parameters'>>;

const NO_TEXT = { pl: '', en: '' };
const OWN_WORDS = {
  type: 'own-words',
  note: 'Written from scratch for this knowledge base.',
} as const;

/** To start without any material and without a model. */
export function blankDraft(
  newId: NewId,
  takenSubjectIds: readonly string[],
  now: number,
): IntakeDraft {
  const empty: UnfinishedSet = {
    subject: {
      id: freeSubjectId(NO_TEXT, takenSubjectIds),
      title: NO_TEXT,
      description: NO_TEXT,
      mindMap: { nodes: [{ id: 'root', label: NO_TEXT, parentId: null }] },
      topics: [],
      glossary: [],
      exercises: [],
    },
    flashcards: [],
  };
  const withTopic = addTopic(empty, null, newId);
  const [topic] = withTopic.subject.topics;
  return newDraft(topic ? addFlashcard(withTopic, topic.id, newId) : withTopic, [], now);
}

export function changeSubject(set: UnfinishedSet, change: SubjectChange): UnfinishedSet {
  const { title } = change;
  return withSubject(set, ({ mindMap }) => ({
    ...change,
    ...(title && {
      mindMap: {
        nodes: mindMap.nodes.map((node) =>
          node.parentId === null ? { ...node, label: title } : node,
        ),
      },
    }),
  }));
}

/** The new topic is the last one. A null parent puts it right below the subject. */
export function addTopic(
  set: UnfinishedSet,
  parentTopicId: string | null,
  newId: NewId,
): UnfinishedSet {
  const id = newId('topic');
  const parentId = nodeIdOf(set, parentTopicId);
  return withSubject(set, ({ topics, mindMap }) => ({
    topics: [
      ...topics,
      {
        id,
        title: NO_TEXT,
        summary: NO_TEXT,
        body: NO_TEXT,
        glossaryIds: [],
        sourceRef: OWN_WORDS,
      },
    ],
    mindMap: { nodes: [...mindMap.nodes, { id, label: NO_TEXT, parentId, topicId: id }] },
  }));
}

export function changeTopic(set: UnfinishedSet, id: string, change: TopicChange): UnfinishedSet {
  const { title } = change;
  return withSubject(set, ({ topics, mindMap }) => ({
    topics: changed(topics, id, change),
    ...(title && {
      mindMap: {
        nodes: mindMap.nodes.map((node) =>
          node.topicId === id ? { ...node, label: title } : node,
        ),
      },
    }),
  }));
}

/** The topics that `id` can go below: all but itself and those below it. */
export function possibleParents({ subject }: UnfinishedSet, id: string): readonly string[] {
  const nodeId = subject.mindMap.nodes.find(({ topicId }) => topicId === id)?.id ?? '';
  const below = new Set(branchOf(outlineOf(subject), nodeId).map(({ node }) => node.topicId));
  return subject.topics.flatMap((topic) => (below.has(topic.id) ? [] : [topic.id]));
}

/** A null parent puts it right below the subject. */
export function moveTopic(
  set: UnfinishedSet,
  id: string,
  parentTopicId: string | null,
): UnfinishedSet {
  if (parentTopicId !== null && !possibleParents(set, id).includes(parentTopicId)) return set;
  const parentId = nodeIdOf(set, parentTopicId);
  return withSubject(set, ({ mindMap }) => ({
    mindMap: {
      nodes: mindMap.nodes.map((node) => (node.topicId === id ? { ...node, parentId } : node)),
    },
  }));
}

/** Gives all that belongs to the topic to the one above it, else to the first. The last one stays. */
export function removeTopic(set: UnfinishedSet, id: string): UnfinishedSet {
  const { mindMap, topics, exercises } = set.subject;
  const node = mindMap.nodes.find(({ topicId }) => topicId === id);
  const remaining = topics.filter((topic) => topic.id !== id);
  const [first] = remaining;
  if (node === undefined || first === undefined) return set;
  const heir = mindMap.nodes.find((other) => other.id === node.parentId)?.topicId ?? first.id;
  const inherited = <T extends { readonly topicId: string }>(items: readonly T[]) =>
    items.map((item) => (item.topicId === id ? { ...item, topicId: heir } : item));
  return {
    subject: {
      ...set.subject,
      topics: remaining,
      exercises: inherited(exercises),
      mindMap: {
        nodes: mindMap.nodes
          .filter((other) => other !== node)
          .map((other) =>
            other.parentId === node.id ? { ...other, parentId: node.parentId } : other,
          ),
      },
    },
    flashcards: inherited(set.flashcards),
  };
}

/** The new flashcard is the last one. */
export function addFlashcard(set: UnfinishedSet, topicId: string, newId: NewId): UnfinishedSet {
  const card = {
    id: newId('flashcard'),
    topicId,
    question: NO_TEXT,
    answer: NO_TEXT,
    sourceRef: OWN_WORDS,
  };
  return { ...set, flashcards: [...set.flashcards, card] };
}

export function changeFlashcard(
  set: UnfinishedSet,
  id: string,
  change: FlashcardChange,
): UnfinishedSet {
  return { ...set, flashcards: changed(set.flashcards, id, change) };
}

export function removeFlashcard(set: UnfinishedSet, id: string): UnfinishedSet {
  return { ...set, flashcards: without(set.flashcards, id) };
}

/** The new term is the last one. With a topic it also shows on the page of that topic. */
export function addTerm(set: UnfinishedSet, topicId: string | null, newId: NewId): UnfinishedSet {
  const id = newId('term');
  const added = withSubject(set, ({ glossary }) => ({
    glossary: [...glossary, { id, term: NO_TEXT, definition: NO_TEXT, sourceRef: OWN_WORDS }],
  }));
  return topicId === null ? added : linkTerm(added, topicId, id, true);
}

export function changeTerm(set: UnfinishedSet, id: string, change: TermChange): UnfinishedSet {
  return withSubject(set, ({ glossary }) => ({ glossary: changed(glossary, id, change) }));
}

/** Decides whether the term shows on the page of the topic. */
export function linkTerm(
  set: UnfinishedSet,
  topicId: string,
  termId: string,
  isLinked: boolean,
): UnfinishedSet {
  return withSubject(set, ({ topics }) => ({
    topics: topics.map((topic) => {
      if (topic.id !== topicId) return topic;
      const others = topic.glossaryIds.filter((id) => id !== termId);
      return { ...topic, glossaryIds: isLinked ? [...others, termId] : others };
    }),
  }));
}

export function removeTerm(set: UnfinishedSet, id: string): UnfinishedSet {
  return withSubject(set, ({ topics, glossary }) => ({
    glossary: without(glossary, id),
    topics: topics.map((topic) => ({
      ...topic,
      glossaryIds: topic.glossaryIds.filter((termId) => termId !== id),
    })),
  }));
}

/** The new exercise is the last one. */
export function addExercise(set: UnfinishedSet, topicId: string, newId: NewId): UnfinishedSet {
  const exercise: UnfinishedExercise = {
    id: newId('exercise'),
    topicId,
    title: NO_TEXT,
    prompt: NO_TEXT,
    parameters: [NEW_PARAMETER],
    answer: { formula: '', unit: '', tolerance: { type: 'relative', value: 0.01 } },
    sourceRef: OWN_WORDS,
  };
  return withSubject(set, ({ exercises }) => ({ exercises: [...exercises, exercise] }));
}

export function changeExercise(
  set: UnfinishedSet,
  id: string,
  change: ExerciseChange,
): UnfinishedSet {
  return withSubject(set, ({ exercises }) => ({ exercises: changed(exercises, id, change) }));
}

export function removeExercise(set: UnfinishedSet, id: string): UnfinishedSet {
  return withSubject(set, ({ exercises }) => ({ exercises: without(exercises, id) }));
}

const NEW_PARAMETER: UnfinishedParameter = {
  name: '',
  type: 'int',
  min: null,
  max: null,
  step: 1,
  unit: '',
};

export function addParameter(set: UnfinishedSet, exerciseId: string): UnfinishedSet {
  return withParameters(set, exerciseId, (parameters) => [...parameters, NEW_PARAMETER]);
}

export function changeParameter(
  set: UnfinishedSet,
  exerciseId: string,
  index: number,
  change: Partial<UnfinishedParameter>,
): UnfinishedSet {
  return withParameters(set, exerciseId, (parameters) =>
    parameters.map((parameter, at) => (at === index ? { ...parameter, ...change } : parameter)),
  );
}

export function removeParameter(
  set: UnfinishedSet,
  exerciseId: string,
  index: number,
): UnfinishedSet {
  return withParameters(set, exerciseId, (parameters) =>
    parameters.filter((_, at) => at !== index),
  );
}

function withSubject(
  set: UnfinishedSet,
  change: (subject: UnfinishedSet['subject']) => Partial<UnfinishedSet['subject']>,
): UnfinishedSet {
  return { ...set, subject: { ...set.subject, ...change(set.subject) } };
}

function withParameters(
  set: UnfinishedSet,
  exerciseId: string,
  change: (parameters: readonly UnfinishedParameter[]) => readonly UnfinishedParameter[],
): UnfinishedSet {
  return withSubject(set, ({ exercises }) => ({
    exercises: exercises.map((exercise) =>
      exercise.id === exerciseId
        ? { ...exercise, parameters: change(exercise.parameters) }
        : exercise,
    ),
  }));
}

function changed<T extends { readonly id: string }>(
  items: readonly T[],
  id: string,
  change: Partial<NoInfer<T>>,
): readonly T[] {
  return items.map((item) => (item.id === id ? { ...item, ...change } : item));
}

function without<T extends { readonly id: string }>(items: readonly T[], id: string): readonly T[] {
  return items.filter((item) => item.id !== id);
}

/** The node of a topic, or the root for null. */
function nodeIdOf({ subject }: UnfinishedSet, topicId: string | null): string | null {
  const { nodes } = subject.mindMap;
  const node = nodes.find((candidate) =>
    topicId === null ? candidate.parentId === null : candidate.topicId === topicId,
  );
  return node?.id ?? null;
}
