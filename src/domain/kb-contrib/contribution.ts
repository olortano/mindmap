import { copyKnownFields, isRecord } from '../decoding/decoder';
import { parseJson } from '../decoding/json';
import type { Subject } from '../knowledge/subject';
import { type KbDraft, kbDraft, type Unfinished } from './draft';
import type { Finding } from './finding';
import { checkKbFiles } from './gates';
import { formatKbJson, KB_SCHEMA_VERSION, type KbFile, subjectFolder } from './kb-file';

export type Contribution =
  /** Only the files that are new or changed. */
  | { readonly ok: true; readonly files: readonly KbFile[] }
  | { readonly ok: false; readonly findings: readonly Finding[] };

/**
 * Adds the drafts to a subject and runs the gates of mindmap-kb over the result. `base` holds every
 * file of the subject: from `subjectFiles` without internet, or the current ones from GitHub.
 */
export function buildContribution(
  subjectId: string,
  base: readonly KbFile[],
  drafts: readonly KbDraft[],
): Contribution {
  const folder = subjectFolder(subjectId);
  if (drafts.length === 0) return refuse(folder, 'empty-contribution');
  if (drafts.some((draft) => draft.subjectId !== subjectId)) {
    throw new RangeError('A contribution adds to one subject: pass only its own drafts.');
  }
  const contents = drafts.map((draft) => copyKnownFields(kbDraft, draft).content);
  const added = contents.flatMap((content) => {
    if (content.kind === 'term') return [];
    const [group, document] =
      content.kind === 'topic' ? ['topics', content.topic] : ['exercises', content.exercise];
    return [documentFile(`${folder}${group}/${document.id}.json`, document)];
  });
  const nodes = contents.flatMap((content) =>
    content.kind === 'topic' ? [{ ...content.node, topicId: content.topic.id }] : [],
  );
  const terms = contents.flatMap((content) => (content.kind === 'term' ? [content.term] : []));
  const extended = [
    ...withNodes(base, `${folder}subject.json`, nodes),
    ...withTerms(base, `${folder}glossary.json`, terms),
  ];

  const replaced = new Set(extended.map(({ path }) => path));
  const changed = [...extended, ...added];
  const findings = checkKbFiles([...base.filter(({ path }) => !replaced.has(path)), ...changed]);
  return findings.length === 0 ? { ok: true, files: changed } : { ok: false, findings };
}

/** Names every field of the subject file, because a subject in the app may carry private flashcards. */
export function subjectFiles(subject: Unfinished<Subject>): readonly KbFile[] {
  const { id, title, description, mindMap, topics, glossary, exercises } = subject;
  const folder = subjectFolder(id);
  return [
    documentFile(`${folder}subject.json`, { id, title, description, mindMap }),
    ...(glossary.length === 0 ? [] : [documentFile(`${folder}glossary.json`, { terms: glossary })]),
    ...topics.map((topic) => documentFile(`${folder}topics/${topic.id}.json`, topic)),
    ...exercises.map((exercise) =>
      documentFile(`${folder}exercises/${exercise.id}.json`, exercise),
    ),
  ];
}

function documentFile(path: string, content: object): KbFile {
  return { path, text: formatKbJson({ schemaVersion: KB_SCHEMA_VERSION, ...content }) };
}

/** Leaves a file it cannot read as it is: the first gate reports what is wrong with it. */
function withNodes(base: readonly KbFile[], path: string, nodes: readonly object[]): KbFile[] {
  const document = readDocument(base, path);
  if (nodes.length === 0 || !isRecord(document) || !isRecord(document.mindMap)) return [];
  const { mindMap } = document;
  if (!Array.isArray(mindMap.nodes)) return [];
  const extended = { ...document, mindMap: { ...mindMap, nodes: [...mindMap.nodes, ...nodes] } };
  return [{ path, text: formatKbJson(extended) }];
}

function withTerms(base: readonly KbFile[], path: string, terms: readonly object[]): KbFile[] {
  if (terms.length === 0) return [];
  if (base.every((file) => file.path !== path)) return [documentFile(path, { terms })];
  const document = readDocument(base, path);
  if (!isRecord(document) || !Array.isArray(document.terms)) return [];
  return [{ path, text: formatKbJson({ ...document, terms: [...document.terms, ...terms] }) }];
}

function readDocument(files: readonly KbFile[], path: string): unknown {
  const file = files.find((candidate) => candidate.path === path);
  return file === undefined ? undefined : parseJson(file.text);
}

function refuse(file: string, code: Finding['code']): Contribution {
  return { ok: false, findings: [{ gate: 1, file, path: '', code, detail: null }] };
}
