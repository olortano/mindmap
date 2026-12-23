import { describe, expect, it } from 'vitest';
import { elasticityExercise } from '../../testing/sample-study-set';
import { decode } from '../decoding/decoder';
import { studySet } from '../kb-intake/decode-study-set';
import { toModelMap } from './model-map';
import type { MapContent, ModelTopic } from './model-reply';
import type { CourseTopic } from './topic';

const topic: CourseTopic = {
  id: '3f0c8a52-1111-4222-8333-444455556666',
  subjectId: 'economics',
  label: 'Wykład 3',
  title: 'Elastyczność, dr Anna Nowak',
  position: 0,
  updatedAt: 1,
};
const NOW = 1_767_225_600_000;
const both = (text: string) => ({ pl: text, en: text });
const node = (id: string, parentId: string | null, page: number): ModelTopic => ({
  id,
  parentId,
  title: both(`Tytuł ${id}`),
  note: both(`Opis ${id}`),
  places: [{ kind: 'page', file: 'a.pdf', number: page }],
});
const content: MapContent = {
  description: both('O popycie.'),
  topics: [node('demand', null, 1), node('elasticity', 'demand', 2)],
  flashcards: [
    { topicId: 'elasticity', question: both('Co to?'), answer: both('Miara.') },
    { topicId: 'demand', question: both('Co to?'), answer: both('Jeszcze raz.') },
  ],
  terms: [
    { id: 'demand-term', topicId: 'demand', term: both('popyt'), definition: both('Chęć zakupu.') },
  ],
  exercises: [elasticityExercise, elasticityExercise],
};

describe('the map of a topic from a model', () => {
  it('has the name of the topic, its nodes with their places, and what helps to learn them', () => {
    const map = toModelMap(topic, content, NOW);
    expect(decode(studySet, map)).toEqual({ ok: true, value: map });
    const { subject, flashcards } = map;
    expect([subject.id, subject.title.pl]).toEqual([
      `topic-${topic.id}`,
      'Wykład 3 · Elastyczność, dr Anna Nowak',
    ]);
    expect(subject.mindMap.nodes.map(({ id, parentId }) => [id, parentId])).toEqual([
      ['root', null],
      ['demand', 'root'],
      ['elasticity', 'demand'],
    ]);
    expect(subject.topics.map(({ body, place }) => [body.pl, place?.pl])).toEqual([
      ['Opis demand', 'strona 1'],
      ['Opis elasticity', 'strona 2'],
    ]);
    expect(subject.topics[0]?.glossaryIds).toEqual(['demand-term']);
    expect(subject.exercises.map(({ id }) => id)).toEqual([
      'price-elasticity',
      'price-elasticity-2',
    ]);
    expect(flashcards.map(({ answer }) => answer.pl)).toEqual(['Miara.']);
  });

  it('names its main branches when the model gave no description', () => {
    const { subject } = toModelMap(topic, { ...content, description: null }, NOW);
    expect(subject.description.pl).toBe('Obejmuje: Tytuł demand.');
  });
});
