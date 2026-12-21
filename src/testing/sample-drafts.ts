import type { KbDraft } from '../domain/kb-contrib/draft';

const OWN_WORDS = {
  type: 'own-words',
  note: 'Written from scratch for this knowledge base; the numbers are invented.',
} as const;

/** One addition of every kind to the statistics subject. They pass all gates of mindmap-kb. */
export const sampleDrafts: readonly KbDraft[] = [
  {
    id: '3f0c8a52-91d7-4e6b-8c24-5b7a9e1d0f36',
    subjectId: 'statistics',
    updatedAt: Date.parse('2026-12-20T10:00:00Z'),
    content: {
      kind: 'topic',
      node: {
        id: 'sampling-methods',
        label: { pl: 'Metody doboru próby', en: 'Sampling methods' },
        parentId: 'statistics-root',
      },
      topic: {
        id: 'sampling-methods',
        title: { pl: 'Metody doboru próby', en: 'Sampling methods' },
        summary: {
          pl: 'Sposób losowania decyduje o tym, co próba mówi o populacji.',
          en: 'How a sample is drawn decides what it says about the population.',
        },
        body: {
          pl: 'W losowaniu warstwowym populację dzieli się na grupy i losuje z każdej osobno.',
          en: 'Stratified sampling splits the population into groups and draws from each one.',
        },
        glossaryIds: ['stratified-sampling'],
        sourceRef: OWN_WORDS,
      },
    },
  },
  {
    id: '7b1e4d90-2c58-4f3a-9a61-e0d2c6f8b415',
    subjectId: 'statistics',
    updatedAt: Date.parse('2026-12-20T10:05:00Z'),
    content: {
      kind: 'term',
      term: {
        id: 'stratified-sampling',
        term: { pl: 'losowanie warstwowe', en: 'stratified sampling' },
        definition: {
          pl: 'Osobne losowanie z każdej grupy, na którą podzielono populację.',
          en: 'A separate draw from every group that the population is split into.',
        },
        sourceRef: OWN_WORDS,
      },
    },
  },
  {
    id: 'c94a6e17-5d03-4b82-b7f9-18a3d5c0e264',
    subjectId: 'statistics',
    updatedAt: Date.parse('2026-12-20T10:10:00Z'),
    content: {
      kind: 'exercise',
      exercise: {
        id: 'stratum-sample-size',
        topicId: 'sampling-methods',
        title: { pl: 'Liczebność próby z warstwy', en: 'Sample size of a stratum' },
        prompt: {
          pl: 'Warstwa stanowi {{share}} populacji, a cała próba liczy {{n}} osób. Ile osób należy wylosować z tej warstwy?',
          en: 'A stratum makes up {{share}} of the population and the whole sample has {{n}} people. How many people should be drawn from this stratum?',
        },
        parameters: [
          { name: 'share', type: 'float', min: 0.2, max: 0.6, step: 0.1, unit: '1' },
          { name: 'n', type: 'int', min: 100, max: 500, step: 50, unit: '1' },
        ],
        answer: {
          formula: 'share * n',
          unit: '1',
          tolerance: { type: 'absolute', value: 0.5 },
        },
        sourceRef: OWN_WORDS,
      },
    },
  },
];
