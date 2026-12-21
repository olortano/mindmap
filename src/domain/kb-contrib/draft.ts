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

/** A topic comes with its point on the mind map. The point always links to that topic. */
export interface TopicDraft {
  readonly kind: 'topic';
  readonly node: Omit<MindMapNode, 'topicId'>;
  readonly topic: Unfinished<Topic>;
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

/** One addition to a subject of the public knowledge base, kept on this device until it is sent. */
export interface KbDraft {
  readonly id: string;
  readonly subjectId: string;
  readonly content: KbDraftContent;
  readonly updatedAt: number;
}

// Only the shape is checked here. `buildContribution` applies the rules for published content.
const text = string();
const localized = object<LocalizedText>({ pl: text, en: text });
const unfinishedNumber = nullable(number());
const sourceRef = object<SourceRef>({
  type: oneOf(['own-words', 'textbook-citation', 'public-spec']),
  note: text,
  url: optional(text),
});

const topicDraft = object<TopicDraft>({
  kind: oneOf(['topic']),
  node: object<TopicDraft['node']>({ id: text, label: localized, parentId: nullable(text) }),
  topic: object<TopicDraft['topic']>({
    id: text,
    title: localized,
    summary: localized,
    body: localized,
    glossaryIds: list(text),
    sourceRef,
  }),
});

const termDraft = object<TermDraft>({
  kind: oneOf(['term']),
  term: object<TermDraft['term']>({ id: text, term: localized, definition: localized, sourceRef }),
});

const exerciseDraft = object<ExerciseDraft>({
  kind: oneOf(['exercise']),
  exercise: object<ExerciseDraft['exercise']>({
    id: text,
    topicId: text,
    title: localized,
    prompt: localized,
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
    answer: object<ExerciseDraft['exercise']['answer']>({
      formula: text,
      unit: text,
      tolerance: object<ExerciseDraft['exercise']['answer']['tolerance']>({
        type: oneOf(['absolute', 'relative']),
        value: unfinishedNumber,
      }),
    }),
    sourceRef,
  }),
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

/** Refuses fields it does not know, so nothing else can travel in a draft. */
export const kbDraft = object<KbDraft>({
  id: string(new RegExp(`^${UUID}`)),
  subjectId: slug,
  content,
  updatedAt: timestamp,
});
