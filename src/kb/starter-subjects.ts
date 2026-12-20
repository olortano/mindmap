import { isRecord } from '../domain/decoding/decoder';
import { decodeSubject } from '../domain/knowledge/decode-subject';
import type { Subject, Topic } from '../domain/knowledge/subject';

const bundle = import.meta.glob<unknown>('./starter/**/*.json', {
  eager: true,
  import: 'default',
});

/** The subjects that ship with the app. scripts/sync-starter-kb.ts updates them. */
export function starterSubjects(): Subject[] {
  return assembleSubjects(bundle);
}

/** Joins the mindmap-kb documents of each subject folder. `files` maps paths to parsed JSON. */
export function assembleSubjects(files: Readonly<Record<string, unknown>>): Subject[] {
  const paths = Object.keys(files).sort();
  const read = (path: string) => readDocument(path, files[path]);
  return paths
    .filter((path) => path.endsWith('/subject.json'))
    .map((path) => {
      const folder = path.slice(0, -'subject.json'.length);
      const readAll = (kind: string) =>
        paths.filter((other) => other.startsWith(`${folder}${kind}/`)).map(read);
      const subject = decodeSubject({
        ...read(path),
        topics: readAll('topics'),
        glossary: read(`${folder}glossary.json`).terms,
        exercises: readAll('exercises'),
      });
      return { ...subject, topics: topicsInMapOrder(subject) };
    });
}

function readDocument(path: string, document: unknown): Record<string, unknown> {
  if (!isRecord(document) || document.schemaVersion !== 1) {
    throw new Error(`${path}: expected a document with schemaVersion 1`);
  }
  const { schemaVersion: _, ...content } = document;
  return content;
}

function topicsInMapOrder({ id, mindMap, topics }: Subject): Topic[] {
  const remaining = new Map(topics.map((topic) => [topic.id, topic]));
  const ordered: Topic[] = [];
  for (const topicId of new Set(mindMap.nodes.flatMap((node) => node.topicId ?? []))) {
    const topic = remaining.get(topicId);
    if (topic === undefined) throw new Error(`${id}: the mind map needs topic "${topicId}"`);
    ordered.push(topic);
    remaining.delete(topicId);
  }
  return [...ordered, ...remaining.values()];
}
