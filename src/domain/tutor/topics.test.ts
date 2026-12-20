import { describe, expect, it } from 'vitest';
import { sampleSubject } from '../../testing/sample-subject';
import type { Subject, Topic } from '../knowledge/subject';
import { rankTopics, resolveTopic } from './topics';

const sourceRef = { type: 'own-words', note: 'Written for tests.' } as const;
const same = (text: string) => ({ pl: text, en: text });
const topic = (id: string, texts: Partial<Topic> = {}): Topic => ({
  id,
  title: same('-'),
  summary: same('-'),
  body: same('-'),
  glossaryIds: [],
  sourceRef,
  ...texts,
});
const subjectWith = (...topics: readonly Topic[]): Subject => ({
  ...sampleSubject('micro'),
  topics,
  glossary: [
    {
      id: 'marginal-cost',
      term: { pl: 'koszt krańcowy', en: 'marginal cost' },
      definition: { pl: 'Przyrost kosztu całkowitego.', en: 'The rise in total cost.' },
      sourceRef,
    },
  ],
});

const plain = [topic('first'), topic('second'), topic('third'), topic('fourth')];

describe('rankTopics', () => {
  it('counts a title above a term, a summary and a body', () => {
    const subject = subjectWith(
      topic('none'),
      topic('body', { body: { pl: 'O kosztach.', en: 'On costs.' } }),
      topic('summary', { summary: { pl: 'Suma kosztów', en: 'Sum of costs' } }),
      topic('term', { glossaryIds: ['marginal-cost'] }),
      topic('title', { title: { pl: 'Koszty', en: 'Costs' } }),
    );
    const order = ['title', 'term', 'summary', 'body', 'none'];
    expect(rankTopics(subject, 'Co to jest koszt?', 'pl')).toEqual(order);
    expect(rankTopics(subject, 'What is a cost?', 'en')).toEqual(order);
  });

  it('counts a title above all the other fields together', () => {
    const subject = subjectWith(
      topic('rest', {
        summary: same('koszt'),
        body: same('koszt'),
        glossaryIds: ['marginal-cost'],
      }),
      topic('title', { title: same('koszt') }),
    );
    expect(rankTopics(subject, 'koszt', 'pl')).toEqual(['title', 'rest']);
  });

  it('prefers the topic that has more words of the question', () => {
    const subject = subjectWith(
      topic('demand', { title: same('popyt') }),
      topic('both', { title: same('popyt i podaż') }),
    );
    expect(rankTopics(subject, 'popyt a podaż', 'pl')).toEqual(['both', 'demand']);
  });

  it('ignores filler words and keeps the order of the subject for ties', () => {
    const subject = subjectWith(topic('first'), topic('second', { body: same('what is the') }));
    expect(rankTopics(subject, 'What is the weather?', 'en')).toEqual(['first', 'second']);
  });
});

describe('resolveTopic', () => {
  it('accepts an id of the subject in any case and with spaces around it', () => {
    expect(resolveTopic(subjectWith(...plain), ' Second\n', 'x', 'pl')).toEqual({
      type: 'topic',
      topicId: 'second',
    });
  });

  it.each([null, 'costs', ''])('offers the three best topics for %j', (claimed) => {
    const subject = subjectWith(...plain, topic('fifth', { title: same('popyt') }));
    expect(resolveTopic(subject, claimed, 'Co to jest popyt?', 'pl')).toEqual({
      type: 'chips',
      topicIds: ['fifth', 'first', 'second'],
    });
  });

  it('offers the first topics when nothing matches', () => {
    expect(resolveTopic(subjectWith(...plain), null, 'pogoda', 'pl')).toEqual({
      type: 'chips',
      topicIds: ['first', 'second', 'third'],
    });
  });

  it('offers both topics of a subject with two', () => {
    expect(resolveTopic(subjectWith(...plain.slice(0, 2)), null, '', 'en')).toEqual({
      type: 'chips',
      topicIds: ['first', 'second'],
    });
  });

  it('pins the only topic and offers nothing without topics', () => {
    expect(resolveTopic(subjectWith(topic('only')), 'unknown', 'x', 'en')).toEqual({
      type: 'topic',
      topicId: 'only',
    });
    expect(resolveTopic(subjectWith(), 'unknown', 'x', 'en')).toEqual({
      type: 'chips',
      topicIds: [],
    });
  });
});
