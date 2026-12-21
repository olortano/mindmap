import type { KbDraft, KbDraftContent } from '../domain/kb-contrib/draft';
import { sampleSubject } from './sample-subject';

const sourceRef = {
  type: 'own-words',
  note: 'Własne słowa, "bez cytatów".',
  url: 'https://example.com/zrodlo?page=1',
} as const;

/** A finished draft of every kind, with every field of the format, in the order SQLite gives back. */
export function sampleKbDrafts(subjectId = 'physics'): readonly KbDraft[] {
  const { topics, glossary, exercises } = sampleSubject();
  const contents: KbDraftContent[] = [
    ...topics.map((topic) => ({
      kind: 'topic' as const,
      node: { id: topic.id, label: topic.title, parentId: 'root' },
      topic: { ...topic, sourceRef },
    })),
    ...glossary.map((term) => ({ kind: 'term' as const, term: { ...term, sourceRef } })),
    ...exercises.map((exercise) => ({
      kind: 'exercise' as const,
      exercise: { ...exercise, sourceRef },
    })),
  ];
  return contents.map((content, index) => ({
    id: `7d3b1f60-94ce-4a27-8e05-b1c6f2a9d83${index}`,
    subjectId,
    content,
    updatedAt: 1_767_225_600_000 + index,
  }));
}

/** What the app has right after the student has opened an empty form. */
export function emptyExerciseDraft(subjectId = 'physics'): KbDraft {
  const text = { pl: '', en: '' };
  return {
    id: '2f8e6c14-0a5d-4b93-9c7e-d4e1b8a03f57',
    subjectId,
    content: {
      kind: 'exercise',
      exercise: {
        id: '',
        topicId: '',
        title: text,
        prompt: text,
        parameters: [{ name: '', type: 'int', min: null, max: null, step: null, unit: '' }],
        answer: { formula: '', unit: '', tolerance: { type: 'relative', value: null } },
        sourceRef: { type: 'own-words', note: '' },
      },
    },
    updatedAt: 1_767_225_600_009,
  };
}
