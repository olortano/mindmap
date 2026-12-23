import { describe, expect, it } from 'vitest';
import {
  listed,
  sampleTopic,
  sampleTopicFile,
  sampleTopicMap,
  topicId,
} from '../../testing/sample-topics';
import { mapSubjectId, type TopicStatus, topicName, topicStatus } from './topic';

it('names a topic with its label, or without one', () => {
  expect(topicName({ label: 'Wykład 3', title: 'Popyt' })).toBe('Wykład 3 · Popyt');
  expect(topicName({ label: '', title: 'Popyt' })).toBe('Popyt');
});

it('gives the map of a topic an id of its own', () => {
  expect(mapSubjectId(topicId(1))).toBe(`topic-${topicId(1)}`);
});

describe('the status of a topic', () => {
  const [a, b] = [sampleTopicFile('a.pdf', 1), sampleTopicFile('b.pdf', 2)];
  const map = sampleTopicMap(1, [a, b]);

  it.each<[string, Parameters<typeof sampleTopic>[1], TopicStatus]>([
    ['no file', { files: [], map: null }, 'no-files'],
    ['a map and no file any more', { files: [], map }, 'no-files'],
    ['files only', { files: [a], map: null }, 'no-map'],
    ['the files of its map', { files: [a, b], map }, 'ready'],
    ['the files of its map in another order', { files: [b, a], map }, 'ready'],
    ['one more file', { files: [a, b, sampleTopicFile('c.pdf', 2)], map }, 'outdated'],
    ['one file less', { files: [a], map }, 'outdated'],
    ['a file added again', { files: [a, { ...b, addedAt: 3 }], map }, 'outdated'],
    ['a file with another name', { files: [a, { ...b, name: 'c.pdf' }], map }, 'outdated'],
  ])('with %s', (_name, change, status) => {
    expect(topicStatus(listed(sampleTopic(1, change)))).toBe(status);
  });
});
