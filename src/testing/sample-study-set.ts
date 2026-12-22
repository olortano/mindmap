import type { ChunkContent, ChunkExercise } from '../domain/kb-intake/reply';
import type { Flashcard, StudySet, StudySubject } from '../domain/kb-intake/study-set';
import type { Subject } from '../domain/knowledge/subject';
import { sampleSubject } from './sample-subject';

const sourceRef = {
  type: 'own-words',
  note: 'Written from scratch for this knowledge base, based on course material, part 1-2.',
} as const;

/** The smallest study set that uses every table. */
export function sampleStudySet(id = 'physics', appliedAt = 1_767_225_600_000): StudySet {
  const card = (cardId: string, pl: string, en: string) => ({
    id: cardId,
    topicId: 'motion',
    question: { pl: `Czym jest ${pl}?`, en: `What is ${en}?` },
    answer: { pl: `To "${pl}": zażółć\n\n½ x²`, en: `It is '${en}' \\ ½ x²` },
    sourceRef,
  });
  return {
    subject: sampleSubject(id),
    flashcards: [card('c1', 'prędkość', 'speed'), card('a2', 'droga', 'distance')],
    appliedAt,
  };
}

/** The subject the way the app studies it. */
export function studySubject(
  subject: Subject = sampleSubject(),
  flashcards: readonly Flashcard[] = [],
): StudySubject {
  return { ...subject, flashcards };
}

/** What a model writes about a chapter of law, which has nothing to calculate. */
export const appealReply: ChunkContent = {
  subject: {
    title: { pl: 'Postępowanie administracyjne', en: 'Administrative procedure' },
    description: {
      pl: 'Jak podważyć decyzję urzędu.',
      en: 'How to challenge a decision of an authority.',
    },
  },
  topics: [
    {
      id: 'appeal',
      parentId: null,
      title: { pl: 'Odwołanie', en: 'Appeal' },
      summary: {
        pl: 'Strona może podważyć decyzję przed organem wyższego stopnia.',
        en: 'A party can challenge a decision before a higher authority.',
      },
      body: {
        pl: 'Organ wyższego stopnia sprawdza całą sprawę jeszcze raz.',
        en: 'The higher authority looks at the whole case again.',
      },
    },
    {
      id: 'appeal-deadline',
      parentId: 'appeal',
      title: { pl: 'Termin', en: 'Deadline' },
      summary: { pl: 'Dwa tygodnie od doręczenia.', en: 'Two weeks from delivery.' },
      body: {
        pl: 'Po tym czasie decyzja staje się ostateczna.',
        en: 'After that the decision becomes final.',
      },
    },
  ],
  flashcards: [
    {
      topicId: 'appeal-deadline',
      question: { pl: 'Ile dni ma strona na odwołanie?', en: 'How many days are there to appeal?' },
      answer: { pl: '14 dni od doręczenia.', en: '14 days from delivery.' },
    },
    {
      topicId: 'appeal',
      question: {
        pl: 'Od jakiej decyzji nie można się odwołać?',
        en: 'Which decision cannot be appealed?',
      },
      answer: { pl: 'Od decyzji ostatecznej.', en: 'A final decision.' },
    },
  ],
  terms: [
    {
      id: 'final-decision',
      topicId: 'appeal',
      term: { pl: 'decyzja ostateczna', en: 'final decision' },
      definition: {
        pl: 'Decyzja, od której nie służy odwołanie.',
        en: 'A decision that cannot be appealed.',
      },
    },
  ],
  exercises: [],
};

export const elasticityExercise: ChunkExercise = {
  id: 'price-elasticity',
  topicId: 'elasticity',
  title: { pl: 'Elastyczność popytu', en: 'Elasticity of demand' },
  prompt: {
    pl: 'Popyt spadł o {{dq}}%, gdy cena wzrosła o {{dp}}%. Oblicz elastyczność.',
    en: 'Demand fell by {{dq}}% when the price rose by {{dp}}%. Calculate the elasticity.',
  },
  parameters: [
    { name: 'dq', type: 'int', min: 5, max: 25, step: 5, unit: '%' },
    { name: 'dp', type: 'int', min: 1, max: 10, step: 1, unit: '%' },
  ],
  answer: {
    formula: '-dq / dp',
    unit: '1',
    tolerance: { type: 'relative', value: 0.01 },
  },
};

/** What a model writes about a chapter with a formula. */
export const elasticityReply: ChunkContent = {
  subject: {
    title: { pl: 'Elastyczność popytu', en: 'Elasticity of demand' },
    description: { pl: 'Jak popyt reaguje na cenę.', en: 'How demand reacts to price.' },
  },
  topics: [
    {
      id: 'elasticity',
      parentId: null,
      title: { pl: 'Elastyczność cenowa', en: 'Price elasticity' },
      summary: {
        pl: 'Stosunek względnej zmiany popytu do względnej zmiany ceny.',
        en: 'The relative change of demand over the relative change of price.',
      },
      body: {
        pl: 'Gdy moduł przekracza 1, popyt reaguje mocniej niż cena.',
        en: 'Above 1 in absolute value, demand reacts more than the price.',
      },
    },
  ],
  flashcards: [
    {
      topicId: 'elasticity',
      question: { pl: 'Kiedy popyt jest elastyczny?', en: 'When is demand elastic?' },
      answer: { pl: 'Gdy |E| > 1.', en: 'When |E| > 1.' },
    },
  ],
  terms: [
    {
      id: 'elastic-demand',
      topicId: 'elasticity',
      term: { pl: 'popyt elastyczny', en: 'elastic demand' },
      definition: { pl: 'Popyt, dla którego |E| > 1.', en: 'Demand with |E| > 1.' },
    },
  ],
  exercises: [elasticityExercise],
};
