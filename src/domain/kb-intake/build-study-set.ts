import { hash } from '../exercises/task';
import type { JsonString } from '../kb-contrib/json';
import type {
  Exercise,
  GlossaryTerm,
  LocalizedText,
  MindMapNode,
  SourceRef,
  Topic,
} from '../knowledge/subject';
import type { Chunk } from './chunks';
import type { ChunkContent } from './reply';
import { freeId, toSlug } from './slug';
import type { Flashcard, StudySetContent } from './study-set';

/** One chunk with what the model has made of it. */
export interface FinishedChunk {
  readonly chunk: Chunk;
  readonly content: ChunkContent;
  /** What the model would not say in its own words. */
  readonly copied: readonly JsonString[];
}

interface GrowingTopic {
  readonly topic: Topic;
  readonly bodies: LocalizedText[];
  readonly glossaryIds: Set<string>;
  readonly chunks: Chunk[];
}

/**
 * Joins the chunks into one subject and its flashcards. The same input gives the same result.
 * Progress is saved by subject id, so the id must not be one of `takenSubjectIds`.
 */
export function buildStudySet(
  [first, ...later]: readonly [FinishedChunk, ...FinishedChunk[]],
  takenSubjectIds: readonly string[],
): StudySetContent {
  const topics = new Map<string, GrowingTopic>();
  const branches: MindMapNode[] = [];
  const terms = new Map<string, GlossaryTerm>();
  const exercises = new Map<string, Exercise>();
  const flashcards = new Map<string, Flashcard>();
  const finished = [first, ...later];
  const topicIds = new Set(
    finished.flatMap(({ content }) => content.topics.map((topic) => topic.id)),
  );
  const rootId = freeId('root', (id) => topicIds.has(id));

  for (const { chunk, content } of finished) {
    const sourceRef = ownWords([chunk]);
    for (const { id, parentId, title, summary, body } of content.topics) {
      const known = topics.get(id);
      if (known !== undefined) {
        known.bodies.push(body);
        known.chunks.push(chunk);
        continue;
      }
      topics.set(id, {
        topic: { id, title, summary, body, glossaryIds: [], sourceRef },
        bodies: [body],
        glossaryIds: new Set(),
        chunks: [chunk],
      });
      branches.push({ id, label: title, parentId: parentId ?? rootId, topicId: id });
    }
    for (const { id, topicId, term, definition } of content.terms) {
      if (!terms.has(id)) terms.set(id, { id, term, definition, sourceRef });
      topics.get(topicId)?.glossaryIds.add(id);
    }
    for (const exercise of content.exercises) {
      const id = freeId(exercise.id, (candidate) => exercises.has(candidate));
      exercises.set(id, { ...exercise, id, sourceRef });
    }
    for (const { topicId, question, answer } of content.flashcards) {
      const id = flashcardId(question);
      if (!flashcards.has(id)) flashcards.set(id, { id, topicId, question, answer, sourceRef });
    }
  }

  const { title, description } = first.content.subject;
  const id = freeId(toSlug(title.en) || toSlug(title.pl) || 'subject', (candidate) =>
    takenSubjectIds.includes(candidate),
  );
  return {
    subject: {
      id,
      title,
      description,
      mindMap: { nodes: [{ id: rootId, label: title, parentId: null }, ...branches] },
      topics: [...topics.values()].map(({ topic, bodies, glossaryIds, chunks }) => ({
        ...topic,
        body: joined(bodies),
        glossaryIds: [...glossaryIds],
        sourceRef: ownWords(chunks),
      })),
      glossary: [...terms.values()],
      exercises: [...exercises.values()],
    },
    flashcards: [...flashcards.values()],
  };
}

/** Follows from the question, so progress on it survives when the material is applied again. */
function flashcardId({ pl, en }: LocalizedText): string {
  return [`${pl}\n${en}`, `${en}\n${pl}`]
    .map((text) => (hash(text) >>> 0).toString(16).padStart(8, '0'))
    .join('');
}

function joined(bodies: readonly LocalizedText[]): LocalizedText {
  const join = (texts: readonly string[]) => [...new Set(texts)].join('\n\n');
  return { pl: join(bodies.map(({ pl }) => pl)), en: join(bodies.map(({ en }) => en)) };
}

/** Never names the file: a file name often holds the name of the lecturer. */
function ownWords(chunks: readonly Chunk[]): SourceRef {
  const parts = chunks.map(({ firstPage, lastPage }) =>
    firstPage === lastPage ? `${firstPage}` : `${firstPage}-${lastPage}`,
  );
  const list = [...new Set(parts)].join(', ');
  return {
    type: 'own-words',
    note: `Written from scratch for this knowledge base, based on course material, part ${list}.`,
  };
}
