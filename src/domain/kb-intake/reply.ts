import {
  type Decoder,
  decode,
  isRecord,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  type Problem,
  string,
} from '../decoding/decoder';
import { parseJson } from '../decoding/json';
import type { Exercise, ExerciseParameter, LocalizedText } from '../knowledge/subject';
import { toSlug } from './slug';

/** What the model writes about one chunk. Everything else in a study set comes from code. */
export interface ChunkContent {
  readonly subject: { readonly title: LocalizedText; readonly description: LocalizedText };
  readonly topics: readonly ChunkTopic[];
  readonly flashcards: readonly ChunkFlashcard[];
  readonly terms: readonly ChunkTerm[];
  readonly exercises: readonly ChunkExercise[];
}

export interface ChunkTopic {
  readonly id: string;
  /** An earlier topic of this chunk or of a chunk before it, so there are no cycles. */
  readonly parentId: string | null;
  readonly title: LocalizedText;
  readonly summary: LocalizedText;
  readonly body: LocalizedText;
}

export interface ChunkFlashcard {
  readonly topicId: string;
  readonly question: LocalizedText;
  readonly answer: LocalizedText;
}

export interface ChunkTerm {
  readonly id: string;
  readonly topicId: string;
  readonly term: LocalizedText;
  readonly definition: LocalizedText;
}

export type ChunkExercise = Omit<Exercise, 'sourceRef'>;

export type ParsedReply =
  | { readonly ok: true; readonly content: ChunkContent }
  | { readonly ok: false; readonly problems: readonly Problem[] };

/** The model writes ids and references by hand, so both take the same way to the same id. */
const id: Decoder<string> = (value, path, problems) => {
  const text = string()(value, path, problems);
  if (text === undefined) return undefined;
  const found = toSlug(text);
  if (found !== '') return found;
  problems.push({ path, code: 'bad-format' });
  return undefined;
};
const localized = object<LocalizedText>({ pl: string(/\S/), en: string(/\S/) });

// The values of an exercise are checked by the gates, which can say what is wrong with them.
const exercise = object<ChunkExercise>({
  id,
  topicId: id,
  title: localized,
  prompt: localized,
  parameters: list(
    object<ExerciseParameter>({
      name: string(),
      type: oneOf(['int', 'float']),
      min: number(),
      max: number(),
      step: number(),
      unit: string(),
    }),
    { max: 20 },
  ),
  answer: object<Exercise['answer']>({
    formula: string(),
    unit: string(),
    tolerance: object<Exercise['answer']['tolerance']>({
      type: oneOf(['absolute', 'relative']),
      value: number(),
    }),
  }),
});

interface ReplyFields extends Omit<ChunkContent, 'exercises'> {
  readonly exercises?: readonly ChunkExercise[];
}

const reply = object<ReplyFields>({
  subject: object<ChunkContent['subject']>({ title: localized, description: localized }),
  topics: list(
    object<ChunkTopic>({
      id,
      parentId: nullable(id),
      title: localized,
      summary: localized,
      body: localized,
    }),
    { max: 60 },
  ),
  flashcards: list(
    object<ChunkFlashcard>({ topicId: id, question: localized, answer: localized }),
    { max: 100 },
  ),
  terms: list(object<ChunkTerm>({ id, topicId: id, term: localized, definition: localized }), {
    max: 100,
  }),
  exercises: optional(list(exercise, { max: 30 })),
});

/** `earlierTopicIds` are the topics of the chunks before this one. */
export function parseReply(
  text: string,
  earlierTopicIds: ReadonlySet<string>,
  allowsExercises: boolean,
): ParsedReply {
  const data = readObject(text);
  if (!isRecord(data)) return { ok: false, problems: [{ path: '', code: 'not-json' }] };
  // Without a calculation in the material any exercise is made up.
  const { exercises: _, ...descriptive } = data;
  const result = decode(reply, allowsExercises ? data : descriptive);
  if (!result.ok) return result;
  const content = { ...result.value, exercises: result.value.exercises ?? [] };
  const problems = checkReferences(content, earlierTopicIds);
  return problems.length === 0 ? { ok: true, content } : { ok: false, problems };
}

/** Local models add their thoughts, a Markdown fence, a greeting or a comma before a bracket. */
function readObject(text: string): unknown {
  const answer = text.slice(text.lastIndexOf('</think>') + 1);
  const json = answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1);
  return parseJson(json) ?? parseJson(withoutTrailingCommas(json));
}

function withoutTrailingCommas(json: string): string {
  return json.replace(
    /("(?:[^"\\]|\\[\s\S])*")|,(?=\s*[}\]])/g,
    (_, text: string | undefined) => text ?? '',
  );
}

function checkReferences(
  { topics, flashcards, terms, exercises }: ChunkContent,
  earlierTopicIds: ReadonlySet<string>,
): Problem[] {
  const known = new Set(earlierTopicIds);
  const problems: Problem[] = [];
  topics.forEach(({ id, parentId }, index) => {
    // A topic that is known already keeps its place in the map.
    if (parentId !== null && !known.has(parentId) && !known.has(id)) {
      problems.push({ path: `topics[${index}].parentId`, code: 'out-of-range' });
    }
    known.add(id);
  });
  if (known.size === 0) problems.push({ path: 'topics', code: 'missing' });
  for (const [name, items] of Object.entries({ flashcards, terms, exercises })) {
    items.forEach(({ topicId }, index) => {
      if (!known.has(topicId)) {
        problems.push({ path: `${name}[${index}].topicId`, code: 'out-of-range' });
      }
    });
  }
  return problems;
}
