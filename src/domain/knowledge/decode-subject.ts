import {
  type Decoder,
  decode,
  describeProblems,
  integer,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  type Problem,
  refine,
  string,
} from '../decoding/decoder';
import { childrenByParent } from './outline';
import type {
  Exercise,
  ExerciseParameter,
  GlossaryTerm,
  LocalizedText,
  MindMapNode,
  SourceRef,
  Subject,
  Topic,
} from './subject';

// The field rules follow schema/index.ts in olortano/mindmap-kb.

export const SLUG = '(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$';
export const slug = string(new RegExp(`^${SLUG}`));
const text = string(/\S/);
export const localized = object<LocalizedText>({ pl: text, en: text });
const positive = number((value) => value > 0);

export const sourceRef = object<SourceRef>({
  type: oneOf(['own-words', 'textbook-citation', 'public-spec']),
  note: text,
  url: optional(
    string(/^(?=.{1,2048}$)https:\/\/[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?::\d+)?(?:[/?#]\S*)?$/),
  ),
});

const mindMapNode = object<MindMapNode>({
  id: slug,
  label: localized,
  parentId: nullable(slug),
  topicId: optional(slug),
});

const mindMap = refine(
  object<Subject['mindMap']>({ nodes: list(mindMapNode, { min: 1, uniqueBy: ['id'] }) }),
  checkTree,
);

function checkTree({ nodes }: Subject['mindMap']): Problem[] {
  const childrenOf = childrenByParent(nodes);
  const roots = childrenOf.get(null) ?? [];
  if (roots.length === 0) return [{ path: 'nodes', code: 'missing' }];
  const connected = new Set(roots);
  for (const { id } of connected) {
    for (const child of childrenOf.get(id) ?? []) connected.add(child);
  }
  return nodes.flatMap((node, index): Problem[] => {
    const path = `nodes[${index}].parentId`;
    if (!connected.has(node)) return [{ path, code: 'out-of-range' }];
    return node.parentId === null && node !== roots[0] ? [{ path, code: 'duplicate' }] : [];
  });
}

const topic = object<Topic>({
  id: slug,
  title: localized,
  summary: localized,
  body: localized,
  glossaryIds: list(slug),
  sourceRef,
  place: optional(localized),
});

const glossaryTerm = object<GlossaryTerm>({
  id: slug,
  term: localized,
  definition: localized,
  sourceRef,
});

const parameter = refine(
  object<ExerciseParameter>({
    name: string(/^[A-Za-z][A-Za-z0-9_]{0,31}$/),
    type: oneOf(['int', 'float']),
    min: number(),
    max: number(),
    step: positive,
    unit: text,
  }),
  checkParameter,
);

function checkParameter({ type, min, max, step }: ExerciseParameter): Problem[] {
  if (type === 'int') {
    const isInteger = integer(Number.isSafeInteger);
    const problems: Problem[] = [];
    for (const [path, value] of Object.entries({ min, max, step })) {
      isInteger(value, path, problems);
    }
    if (problems.length > 0) return problems;
  }
  if (min >= max) return [{ path: 'max', code: 'out-of-range' }];
  const steps = (max - min) / step;
  const reachesMax = Math.abs(steps - Math.round(steps)) <= 1e-9 * Math.max(1, steps);
  return reachesMax ? [] : [{ path: 'step', code: 'out-of-range' }];
}

const tolerance = refine(
  object<Exercise['answer']['tolerance']>({
    type: oneOf(['absolute', 'relative']),
    value: positive,
  }),
  ({ type, value }) =>
    type === 'relative' && value >= 1 ? [{ path: 'value', code: 'out-of-range' }] : [],
);

const exercise = object<Exercise>({
  id: slug,
  topicId: slug,
  title: localized,
  prompt: localized,
  parameters: list(parameter, { min: 1, max: 6 }),
  answer: object<Exercise['answer']>({
    formula: string(/^(?=[\s\S]*\S)[\s\S]{1,500}$/),
    unit: text,
    tolerance,
  }),
  sourceRef,
});

export const subject: Decoder<Subject> = refine(
  object<Subject>({
    id: slug,
    title: localized,
    description: localized,
    mindMap,
    topics: list(topic, { uniqueBy: ['id'] }),
    glossary: list(glossaryTerm, { uniqueBy: ['id'] }),
    exercises: list(exercise),
  }),
  checkNodeTopics,
);

function checkNodeTopics({ mindMap, topics }: Subject): Problem[] {
  const ids = new Set(topics.map(({ id }) => id));
  return mindMap.nodes.flatMap(({ topicId }, index): Problem[] =>
    topicId === undefined || ids.has(topicId)
      ? []
      : [{ path: `mindMap.nodes[${index}].topicId`, code: 'out-of-range' }],
  );
}

export function decodeSubject(data: unknown): Subject {
  const result = decode(subject, data);
  if (!result.ok) throw new Error(`Invalid subject. ${describeProblems(result.problems)}`);
  return result.value;
}
