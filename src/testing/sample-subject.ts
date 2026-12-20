import type { Exercise, Subject } from '../domain/knowledge/subject';

const text = (en: string) => ({ pl: `${en} (pl)`, en });
const sourceRef = { type: 'own-words', note: 'Written for tests.' } as const;

/** The smallest subject that uses every field of the format. */
export function sampleSubject(id = 'physics'): Subject {
  return {
    id,
    title: text('Physics'),
    description: text('How things move.'),
    mindMap: {
      nodes: [
        { id: 'root', label: text('Physics'), parentId: null },
        { id: 'motion', label: text('Motion'), parentId: 'root', topicId: 'motion' },
      ],
    },
    topics: [
      {
        id: 'motion',
        title: text('Motion'),
        summary: text('Change of position.'),
        body: text('First paragraph.\n\nSecond paragraph.'),
        glossaryIds: ['speed'],
        sourceRef: { ...sourceRef, url: 'https://example.com/motion?page=1' },
      },
    ],
    glossary: [
      { id: 'speed', term: text('speed'), definition: text('Distance over time.'), sourceRef },
    ],
    exercises: [
      {
        id: 'average-speed',
        topicId: 'motion',
        title: text('Average speed'),
        prompt: text('You walk {{s}} m in {{t}} s.'),
        parameters: [
          { name: 's', type: 'int', min: 10, max: 100, step: 10, unit: 'm' },
          { name: 't', type: 'float', min: 0.5, max: 2, step: 0.1, unit: 's' },
        ],
        answer: { formula: 's / t', unit: 'm/s', tolerance: { type: 'relative', value: 0.01 } },
        sourceRef,
      },
    ],
  };
}

export function subjectWithTree(
  tree: readonly (readonly [id: string, parentId: string | null, topicId?: string])[],
): Subject {
  const nodes = tree.map(([id, parentId, topicId]) => ({
    id,
    label: text(id),
    parentId,
    ...(topicId === undefined ? {} : { topicId }),
  }));
  return { ...sampleSubject(), mindMap: { nodes } };
}

/** An exercise whose every variant has exactly these numbers. */
export function exerciseWith(
  formula: string,
  numbers: Readonly<Record<string, number>>,
  answer: Partial<Exercise['answer']> = {},
): Exercise {
  return {
    id: 'fixed-numbers',
    topicId: 'motion',
    title: text('Fixed numbers'),
    prompt: text('Calculate.'),
    parameters: Object.entries(numbers).map(([name, value]) => ({
      name,
      type: 'float',
      min: value,
      max: value,
      step: 1,
      unit: '1',
    })),
    answer: { formula, unit: 'PLN', tolerance: { type: 'relative', value: 0.01 }, ...answer },
    sourceRef,
  };
}
