import { describe, expect, it } from 'vitest';
import { assembleSubjects, starterSubjects } from './starter-subjects';

describe('starterSubjects', () => {
  it('loads both bundled subjects with their topics in mind-map order', () => {
    const topics = starterSubjects().map(({ id, topics }) => [id, topics.map((topic) => topic.id)]);
    expect(topics).toEqual([
      ['microeconomics', expect.any(Array)],
      ['statistics', expect.any(Array)],
    ]);
    for (const { mindMap, topics: ordered } of starterSubjects()) {
      const mentioned = mindMap.nodes.flatMap((node) => node.topicId ?? []);
      expect(ordered.map((topic) => topic.id)).toEqual([...new Set(mentioned)]);
      expect(ordered).toHaveLength(4);
    }
  });

  it('links every exercise and glossary reference to an existing record', () => {
    for (const { topics, glossary, exercises } of starterSubjects()) {
      const topicIds = topics.map(({ id }) => id);
      const termIds = glossary.map(({ id }) => id);
      expect(exercises).toHaveLength(4);
      expect(topicIds).toEqual(expect.arrayContaining(exercises.map(({ topicId }) => topicId)));
      expect(termIds).toEqual(expect.arrayContaining(topics.flatMap((topic) => topic.glossaryIds)));
    }
  });
});

describe('assembleSubjects', () => {
  const text = { pl: 'tekst', en: 'text' };
  const sourceRef = { type: 'own-words', note: 'Written for tests.' };
  const topic = (id: string) => ({
    schemaVersion: 1,
    id,
    title: text,
    summary: text,
    body: text,
    glossaryIds: [],
    sourceRef,
  });
  const root = { id: 'root', label: text, parentId: null };
  const node = (id: string, topicId: string) => ({ id, label: text, parentId: 'root', topicId });
  const files = {
    './starter/art/subject.json': {
      schemaVersion: 1,
      id: 'art',
      title: text,
      description: text,
      mindMap: { nodes: [root, node('one', 'sculpture'), node('two', 'painting')] },
    },
    './starter/art/glossary.json': { schemaVersion: 1, terms: [] },
    './starter/art/topics/painting.json': topic('painting'),
    './starter/art/topics/sculpture.json': topic('sculpture'),
  };

  it('orders topics by the mind map, not by file name', () => {
    const [art] = assembleSubjects(files);
    expect(art?.topics.map(({ id }) => id)).toEqual(['sculpture', 'painting']);
  });

  it.each([
    [
      'a newer document',
      { './starter/art/topics/painting.json': { ...topic('painting'), schemaVersion: 2 } },
      'topics/painting.json',
    ],
    ['a missing glossary', { './starter/art/glossary.json': undefined }, 'glossary.json'],
    [
      'an invalid topic',
      { './starter/art/topics/painting.json': { ...topic('painting'), body: 1 } },
      'topics[0].body: wrong-type',
    ],
    [
      'a mind map without its topic',
      { './starter/art/topics/painting.json': topic('drawing') },
      'mindMap.nodes[2].topicId: out-of-range',
    ],
  ])('throws on %s', (_name, change, message) => {
    expect(() => assembleSubjects({ ...files, ...change })).toThrow(message);
  });
});
