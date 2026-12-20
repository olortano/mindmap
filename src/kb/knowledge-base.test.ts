import { expect, it } from 'vitest';
import { parseKnowledgeBase, serializeKnowledgeBase } from './knowledge-base';

const concept = { id: 'cell', title: 'Cell', body: 'The basic unit of life.' };

it('round-trips a knowledge base', () => {
  const knowledgeBase = { formatVersion: 1, concepts: [concept] } as const;
  expect(parseKnowledgeBase(serializeKnowledgeBase(knowledgeBase))).toEqual(knowledgeBase);
});

it('drops private fields that were attached to exported objects', () => {
  const json = serializeKnowledgeBase({
    formatVersion: 1,
    concepts: [{ ...concept, mastery: 0.4, apiKey: 'sk-live-123' } as typeof concept],
    ...{ answers: ['wrong'] },
  });
  expect(JSON.parse(json)).toEqual({ formatVersion: 1, concepts: [concept] });
});

it('says what is wrong with a malformed file', () => {
  expect(() => parseKnowledgeBase('{"formatVersion":2}')).toThrow(/formatVersion 1/);
  expect(() => parseKnowledgeBase('{"formatVersion":1,"concepts":[{"id":"cell"}]}')).toThrow(
    /Concept 0 needs/,
  );
});
