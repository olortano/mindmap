import { freeSubjectId } from '../kb-intake/slug';
import type { LocalizedText, Subject } from '../knowledge/subject';
import { withoutApiKeys } from '../redaction/redact-api-keys';

/** An ordinary subject whose map is only its root. The student gives one name, for both languages. */
export function newSubject(
  name: string,
  description: LocalizedText,
  takenIds: readonly string[],
): Subject {
  const trimmed = name.trim();
  const texts = withoutApiKeys({ title: { pl: trimmed, en: trimmed }, description });
  return {
    id: freeSubjectId(texts.title, takenIds),
    ...texts,
    mindMap: { nodes: [{ id: 'root', label: texts.title, parentId: null }] },
    topics: [],
    glossary: [],
    exercises: [],
  };
}
