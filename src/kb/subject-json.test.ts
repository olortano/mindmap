import { expect, it } from 'vitest';
import { sampleSubject } from '../testing/sample-subject';
import { parseSubject, serializeSubject } from './subject-json';

it('round-trips a subject', () => {
  expect(parseSubject(serializeSubject(sampleSubject()))).toEqual(sampleSubject());
});

it('drops private fields that were attached to exported objects', () => {
  const subject = sampleSubject();
  const withPrivateFields = {
    ...subject,
    apiKey: 'sk-live-123',
    toJSON: () => ({ apiKey: 'sk-live-123' }),
    mindMap: { ...subject.mindMap, openNodes: ['root'] },
    topics: subject.topics.map((topic) => ({
      ...topic,
      mastery: 0.4,
      title: { ...topic.title, note: 'private' },
    })),
    exercises: subject.exercises.map((exercise) => ({ ...exercise, answers: ['wrong'] })),
  };
  expect(JSON.parse(serializeSubject(withPrivateFields))).toEqual(subject);
});

it('refuses to write a subject that could not be read back', () => {
  expect(() => serializeSubject({ ...sampleSubject(), id: '' })).toThrow('id: bad-format');
});

it('says what is wrong with a malformed file', () => {
  expect(() => parseSubject(JSON.stringify({ ...sampleSubject(), topics: {} }))).toThrow(
    'topics: wrong-type',
  );
});
