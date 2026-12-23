import {
  type Decoder,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  string,
} from '../decoding/decoder';
import { slug } from '../knowledge/decode-subject';
import type {
  Exercise,
  ExerciseParameter,
  GlossaryTerm,
  LocalizedText,
  MindMapNode,
  SourceRef,
  Topic,
} from '../knowledge/subject';
import { timestamp, UUID } from '../snapshot/fields';

/** A T that is still being written: texts may be empty or wrong, and a number may be missing. */
export type Unfinished<T> = T extends number
  ? number | null
  : T extends readonly (infer Item)[]
    ? readonly Unfinished<Item>[]
    : T extends object
      ? { readonly [Key in keyof T]: Unfinished<T[Key]> }
      : T;

/** Without the place in the files of the student, which nobody else can open. */
type UnfinishedTopic = Omit<Unfinished<Topic>, 'place'>;

export interface TopicDraft {
  readonly kind: 'topic';
  readonly node: Omit<MindMapNode, 'topicId'>;
  readonly topic: UnfinishedTopic;
}

export interface TermDraft {
  readonly kind: 'term';
  readonly term: Unfinished<GlossaryTerm>;
}

export interface ExerciseDraft {
  readonly kind: 'exercise';
  readonly exercise: Unfinished<Exercise>;
}

export type KbDraftContent = TopicDraft | TermDraft | ExerciseDraft;

export const KB_DRAFT_KINDS = ['topic', 'term', 'exercise'] as const satisfies readonly [
  KbDraftContent['kind'],
  ...KbDraftContent['kind'][],
];

export interface KbDraft {
  readonly id: string;
  readonly subjectId: string;
  readonly content: KbDraftContent;
  readonly updatedAt: number;
}

// Only the shape is checked here. The gates apply the rules for published content.
const text = string();
export const unfinishedText = object<LocalizedText>({ pl: text, en: text });
const unfinishedNumber = nullable(number());
export const unfinishedSource = object<SourceRef>({
  type: oneOf(['own-words', 'textbook-citation', 'public-spec']),
  note: text,
  url: optional(text),
});

export const unfinishedTopic = object<UnfinishedTopic>({
  id: text,
  title: unfinishedText,
  summary: unfinishedText,
  body: unfinishedText,
  glossaryIds: list(text),
  sourceRef: unfinishedSource,
});

export const unfinishedTerm = object<Unfinished<GlossaryTerm>>({
  id: text,
  term: unfinishedText,
  definition: unfinishedText,
  sourceRef: unfinishedSource,
});

export const unfinishedExercise = object<Unfinished<Exercise>>({
  id: text,
  topicId: text,
  title: unfinishedText,
  prompt: unfinishedText,
  parameters: list(
    object<Unfinished<ExerciseParameter>>({
      name: text,
      type: oneOf(['int', 'float']),
      min: unfinishedNumber,
      max: unfinishedNumber,
      step: unfinishedNumber,
      unit: text,
    }),
  ),
  answer: object<Unfinished<Exercise['answer']>>({
    formula: text,
    unit: text,
    tolerance: object<Unfinished<Exercise['answer']['tolerance']>>({
      type: oneOf(['absolute', 'relative']),
      value: unfinishedNumber,
    }),
  }),
  sourceRef: unfinishedSource,
});

const topicDraft = object<TopicDraft>({
  kind: oneOf(['topic']),
  node: object<TopicDraft['node']>({ id: text, label: unfinishedText, parentId: nullable(text) }),
  topic: unfinishedTopic,
});

const termDraft = object<TermDraft>({ kind: oneOf(['term']), term: unfinishedTerm });

const exerciseDraft = object<ExerciseDraft>({
  kind: oneOf(['exercise']),
  exercise: unfinishedExercise,
});

const DECODERS: Readonly<Record<KbDraftContent['kind'], Decoder<KbDraftContent>>> = {
  topic: topicDraft,
  term: termDraft,
  exercise: exerciseDraft,
};

const content: Decoder<KbDraftContent> = (value, path, problems) => {
  const kind = typeof value === 'object' && value !== null && 'kind' in value ? value.kind : null;
  const known = KB_DRAFT_KINDS.find((candidate) => candidate === kind);
  if (known !== undefined) return DECODERS[known](value, path, problems);
  problems.push({ path: path === '' ? 'kind' : `${path}.kind`, code: 'out-of-range' });
  return undefined;
};

export const kbDraft = object<KbDraft>({
  id: string(new RegExp(`^${UUID}`)),
  subjectId: slug,
  content,
  updatedAt: timestamp,
});
