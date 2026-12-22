import { z } from 'zod';
import type { SchemaCode } from './finding';
import { KB_SCHEMA_VERSION } from './kb-file';

// Zod speeds up objects with code made by `new Function`. The app never runs text as code, and its
// content security policy reports even the attempt. A schema reads this setting when it is created.
z.config({ jitless: true });

// The rules follow schema/index.ts in olortano/mindmap-kb. The messages are codes, which the app
// translates.
const code = (value: SchemaCode) => value;

export const schemaVersion = z.literal(KB_SCHEMA_VERSION, code('unsupported-version'));
export const slug = z
  .string()
  .max(64, code('too-long'))
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, code('bad-id'));
const text = z.string().regex(/\S/, code('blank'));
export const localized = z.strictObject({ pl: text, en: text });

export const sourceRef = z.strictObject({
  type: z.enum(['own-words', 'textbook-citation', 'public-spec'], code('unknown-option')),
  note: z
    .string()
    .regex(/\S/, code('bad-source'))
    .regex(
      /^(?![\s\S]*(?:(?<![a-z])(?:todos?|tbd|fixme|slides?|slideshow|pptx?|powerpoint)(?![a-z])|slajd))/i,
      code('bad-source'),
    ),
  url: z
    .string()
    .max(2048, code('too-long'))
    .regex(/^https:\/\/[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?::\d+)?(?:[/?#]\S*)?$/, code('bad-url'))
    .optional(),
});

const mindMapNode = z.strictObject({
  id: slug,
  label: localized,
  parentId: slug.nullable(),
  topicId: slug.optional(),
});

export const subjectSchema = z.strictObject({
  schemaVersion,
  id: slug,
  title: localized,
  description: localized,
  mindMap: z.strictObject({ nodes: z.array(mindMapNode).min(1, code('empty-list')) }),
});

export const topicSchema = z.strictObject({
  schemaVersion,
  id: slug,
  title: localized,
  summary: localized,
  body: localized,
  glossaryIds: z.array(slug),
  sourceRef,
});

const glossaryTerm = z.strictObject({
  id: slug,
  term: localized,
  definition: localized,
  sourceRef,
});

export const glossarySchema = z.strictObject({
  schemaVersion,
  terms: z.array(glossaryTerm).min(1, code('empty-list')),
});

const parameterName = z
  .string()
  .max(32, code('too-long'))
  .regex(/^[A-Za-z][A-Za-z0-9_]*$/, code('bad-name'));
const integer = z.int(code('not-integer'));

const parameter = z
  .discriminatedUnion(
    'type',
    [
      z.strictObject({
        name: parameterName,
        type: z.literal('int'),
        min: integer,
        max: integer,
        step: integer.positive(code('not-positive')),
        unit: text,
      }),
      z.strictObject({
        name: parameterName,
        type: z.literal('float'),
        min: z.number(),
        max: z.number(),
        step: z.number().positive(code('not-positive')),
        unit: text,
      }),
    ],
    code('unknown-option'),
  )
  .superRefine(({ min, max, step }, context) => {
    if (min >= max) {
      context.addIssue({ code: 'custom', path: ['max'], message: code('max-not-above-min') });
      return;
    }
    const steps = (max - min) / step;
    if (Math.abs(steps - Math.round(steps)) > 1e-9 * Math.max(1, steps)) {
      context.addIssue({ code: 'custom', path: ['step'], message: code('step-misses-max') });
    }
  });

const positive = z.number().positive(code('not-positive'));
const tolerance = z.discriminatedUnion(
  'type',
  [
    z.strictObject({ type: z.literal('absolute'), value: positive }),
    z.strictObject({
      type: z.literal('relative'),
      value: positive.lt(1, code('tolerance-too-large')),
    }),
  ],
  code('unknown-option'),
);

// The second gate calculates 3^n combinations of n parameters.
export const parameters = z.array(parameter).min(1, code('empty-list')).max(6, code('too-many'));
export const answer = z.strictObject({
  formula: text.max(500, code('too-long')),
  unit: text,
  tolerance,
});

export const exerciseSchema = z.strictObject({
  schemaVersion,
  id: slug,
  topicId: slug,
  title: localized,
  prompt: localized,
  parameters,
  answer,
  sourceRef,
});

export type SubjectFile = z.infer<typeof subjectSchema>;
export type TopicFile = z.infer<typeof topicSchema>;
export type GlossaryFile = z.infer<typeof glossarySchema>;
export type ExerciseFile = z.infer<typeof exerciseSchema>;
