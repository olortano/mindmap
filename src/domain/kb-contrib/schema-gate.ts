import type { z } from 'zod';
import { fieldPath } from '../decoding/decoder';
import { parseJson } from '../decoding/json';
import { isReservedName } from '../exercises/formula';
import { type Finding, SCHEMA_CODES } from './finding';
import type { KbFile } from './kb-file';
import {
  type ExerciseFile,
  exerciseSchema,
  type GlossaryFile,
  glossarySchema,
  type SubjectFile,
  subjectSchema,
  type TopicFile,
  topicSchema,
} from './schema';

export interface Loaded<T> {
  readonly file: string;
  /** The file or folder name, which must be the id of the document. */
  readonly name: string;
  readonly data: T;
}

interface SubjectTree {
  readonly folder: string;
  readonly subjects: Loaded<SubjectFile>[];
  readonly glossaries: Loaded<GlossaryFile>[];
  readonly topics: Loaded<TopicFile>[];
  readonly exercises: Loaded<ExerciseFile>[];
  /** Files that exist, even with mistakes, so that one mistake is not reported by every reference. */
  readonly existing: Set<string>;
}

type Report = (file: string, path: string, code: Finding['code'], detail?: string | null) => void;

const LAYOUT = /^(subjects\/([^/]+)\/)(?:(subject|glossary)|(topics|exercises)\/([^/]+))\.json$/;

/**
 * Gate 1: the shape of every document, unique ids, references, and the same placeholders in both
 * languages.
 */
export function checkSchema(files: readonly KbFile[]): {
  readonly findings: readonly Finding[];
  readonly exercises: readonly Loaded<ExerciseFile>[];
} {
  const findings: Finding[] = [];
  const report: Report = (file, path, code, detail = null) => {
    findings.push({ gate: 1, file, path, code, detail });
  };
  const trees = new Map<string, SubjectTree>();

  reportDuplicates(
    files.map(({ path }) => path),
    (_, path) => report(path, '', 'duplicate'),
  );
  for (const file of files) {
    if (!/^subjects\/.*\.json$/is.test(file.path)) continue;
    const [, folder, subjectId = '', single, group, name = ''] = LAYOUT.exec(file.path) ?? [];
    if (folder === undefined) {
      report(file.path, '', 'unexpected-location');
      continue;
    }
    const tree = trees.get(folder) ?? {
      folder,
      subjects: [],
      glossaries: [],
      topics: [],
      exercises: [],
      existing: new Set(),
    };
    trees.set(folder, tree);
    tree.existing.add(file.path);
    if (single === 'subject') tree.subjects.push(...load(subjectSchema, file, subjectId, report));
    else if (single === 'glossary') tree.glossaries.push(...load(glossarySchema, file, '', report));
    else if (group === 'topics') tree.topics.push(...load(topicSchema, file, name, report));
    else tree.exercises.push(...load(exerciseSchema, file, name, report));
  }

  for (const tree of trees.values()) checkReferences(tree, report);
  return { findings, exercises: [...trees.values()].flatMap(({ exercises }) => exercises) };
}

function load<T>(schema: z.ZodType<T>, file: KbFile, name: string, report: Report): Loaded<T>[] {
  const document = parseJson(file.text);
  if (document === undefined) {
    report(file.path, '', 'not-json');
    return [];
  }
  const result = schema.safeParse(document, { reportInput: true });
  if (result.success) return [{ file: file.path, name, data: result.data }];
  for (const issue of result.error.issues) {
    report(file.path, pathOf(issue.path), ...describe(issue));
  }
  return [];
}

function pathOf(segments: readonly PropertyKey[]): string {
  return segments.reduce<string>(
    (path, segment) =>
      typeof segment === 'number' ? `${path}[${segment}]` : fieldPath(path, String(segment)),
    '',
  );
}

function describe(issue: z.core.$ZodIssue): [Finding['code'], string | null] {
  if (issue.code === 'unrecognized_keys') return ['unknown-field', issue.keys.join(', ')];
  // A draft keeps a number that is not written yet as null.
  if (issue.code !== 'custom' && (issue.input === undefined || issue.input === null)) {
    return ['missing', null];
  }
  return [SCHEMA_CODES.find((code) => code === issue.message) ?? 'wrong-type', null];
}

function checkReferences(tree: SubjectTree, report: Report): void {
  const { folder, subjects, glossaries, topics, exercises, existing } = tree;
  if (!existing.has(`${folder}subject.json`)) report(`${folder}subject.json`, '', 'missing');

  for (const { file, name, data } of [...subjects, ...topics, ...exercises]) {
    if (data.id !== name) report(file, 'id', 'id-not-file-name', name);
  }
  for (const group of [topics, exercises]) {
    // Two files with the same path are reported already.
    const byFile = [...new Map(group.map((document) => [document.file, document])).values()];
    reportDuplicates(
      byFile.map(({ data }) => data.id),
      (index, id) => report(byFile[index]?.file ?? '', 'id', 'duplicate', id),
    );
  }

  const topicExists = (id: string) => existing.has(`${folder}topics/${id}.json`);
  for (const subject of subjects) checkMindMap(subject, topicExists, report);

  for (const { file, data } of glossaries) {
    reportDuplicates(
      data.terms.map(({ id }) => id),
      (index, id) => report(file, `terms[${index}].id`, 'duplicate', id),
    );
  }
  const termIds = new Set(glossaries.flatMap(({ data }) => data.terms.map(({ id }) => id)));
  const isGlossaryBroken = existing.has(`${folder}glossary.json`) && glossaries.length === 0;
  for (const { file, data } of topics) {
    data.glossaryIds.forEach((id, index) => {
      if (termIds.has(id) || isGlossaryBroken) return;
      report(file, `glossaryIds[${index}]`, 'unknown-reference', id);
    });
    reportDuplicates(data.glossaryIds, (index, id) =>
      report(file, `glossaryIds[${index}]`, 'duplicate', id),
    );
  }

  for (const exercise of exercises) {
    const { file, data } = exercise;
    if (!topicExists(data.topicId)) report(file, 'topicId', 'unknown-reference', data.topicId);
    checkPlaceholders(exercise, report);
  }
}

function checkMindMap(
  { file, data }: Loaded<SubjectFile>,
  topicExists: (id: string) => boolean,
  report: Report,
): void {
  const { nodes } = data.mindMap;
  const parentOf = new Map(nodes.map(({ id, parentId }) => [id, parentId]));
  reportDuplicates(
    nodes.map(({ id }) => id),
    (index, id) => report(file, `mindMap.nodes[${index}].id`, 'duplicate', id),
  );
  const roots = nodes.filter(({ parentId }) => parentId === null);
  if (roots.length !== 1) {
    report(file, 'mindMap.nodes', 'not-one-root', roots.map(({ id }) => id).join(', '));
  }
  nodes.forEach(({ id, parentId, topicId }, index) => {
    const at = `mindMap.nodes[${index}]`;
    if (topicId !== undefined && !topicExists(topicId)) {
      report(file, `${at}.topicId`, 'unknown-reference', topicId);
    }
    if (parentId === null) return;
    if (!parentOf.has(parentId)) {
      report(file, `${at}.parentId`, 'unknown-reference', parentId);
      return;
    }
    const ancestors = new Set<string>();
    for (
      let ancestor: string | null = parentId;
      ancestor !== null && !ancestors.has(ancestor);
      ancestor = parentOf.get(ancestor) ?? null
    ) {
      ancestors.add(ancestor);
    }
    if (ancestors.has(id)) report(file, `${at}.parentId`, 'own-ancestor', id);
  });
}

const PLACEHOLDER = /\{\{([A-Za-z][A-Za-z0-9_]*)\}\}/g;

function checkPlaceholders({ file, data }: Loaded<ExerciseFile>, report: Report): void {
  const names = data.parameters.map(({ name }) => name);
  reportDuplicates(names, (index, name) =>
    report(file, `parameters[${index}].name`, 'duplicate', name),
  );
  names.forEach((name, index) => {
    if (isReservedName(name)) report(file, `parameters[${index}].name`, 'reserved-name', name);
  });

  const declared = new Set(names);
  for (const language of ['pl', 'en'] as const) {
    if (data.title[language].includes('{{')) {
      report(file, `title.${language}`, 'placeholder-in-title');
    }
    const prompt = data.prompt[language];
    const used = new Set([...prompt.matchAll(PLACEHOLDER)].map(([, name = '']) => name));
    const rest = prompt.replace(PLACEHOLDER, '');
    const malformed = rest.indexOf('{{');
    const path = `prompt.${language}`;
    if (malformed !== -1) {
      report(file, path, 'malformed-placeholder', rest.slice(malformed, malformed + 20));
    }
    for (const name of used) {
      if (!declared.has(name)) report(file, path, 'undeclared-placeholder', name);
    }
    for (const name of declared) {
      if (!used.has(name)) report(file, path, 'missing-placeholder', name);
    }
  }
}

function reportDuplicates(
  values: readonly string[],
  onDuplicate: (index: number, value: string) => void,
): void {
  const seen = new Set<string>();
  values.forEach((value, index) => {
    if (seen.has(value)) onDuplicate(index, value);
    seen.add(value);
  });
}
