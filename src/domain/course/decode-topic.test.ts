import { expect, it } from 'vitest';
import {
  listed,
  sampleTopic,
  sampleTopicFile,
  sampleTopicMap,
  topicId,
} from '../../testing/sample-topics';
import { decode } from '../decoding/decoder';
import { courseTopic, listedTopic, topicFile, topicMap, topicRecord } from './decode-topic';

const API_KEY = `sk-proj-${'Ab1'.repeat(12)}`;
const file = sampleTopicFile();
const page = { number: 1, text: 'a' };
const map = sampleTopicMap(1);

const problemsWith = (change: object) => {
  const result = decode(topicRecord, { ...sampleTopic(), ...change });
  return result.ok ? [] : result.problems.map(({ path, code }) => `${path} ${code}`);
};

it('reads a topic and each of its parts', () => {
  const { files: _files, map: _map, ...topic } = sampleTopic();
  const record = sampleTopic();
  const list = listed(record);
  expect(decode(courseTopic, topic)).toEqual({ ok: true, value: topic });
  expect(decode(topicFile, file)).toEqual({ ok: true, value: file });
  expect(decode(topicMap(topic.id), map)).toEqual({ ok: true, value: map });
  expect(decode(topicRecord, record)).toEqual({ ok: true, value: record });
  expect(decode(listedTopic, list)).toEqual({ ok: true, value: list });
});

it.each<[string, object]>([
  ['no label', { label: '' }],
  ['the longest label', { label: 'ż'.repeat(40) }],
  ['the longest title', { title: 'ż'.repeat(120) }],
  ['no file and no map', { files: [], map: null }],
  [
    'more files than the form takes',
    { files: Array.from({ length: 25 }, (_, index) => sampleTopicFile(`${index}.pdf`)) },
  ],
  ['a long label that is short without the key in it', { label: `${API_KEY} ${API_KEY}` }],
])('accepts %s', (_name, change) => {
  expect(problemsWith(change)).toEqual([]);
});

it.each<[string, object, string]>([
  ['an id that is no UUID', { id: 'topic-1', map: null }, 'id bad-format'],
  ['a subject that is no id', { subjectId: 'Moja fizyka' }, 'subjectId bad-format'],
  ['a label that is too long', { label: 'a'.repeat(41) }, 'label bad-format'],
  ['a blank title', { title: ' \n' }, 'title bad-format'],
  ['a title that is too long', { title: 'a'.repeat(121) }, 'title bad-format'],
  ['a negative position', { position: -1 }, 'position out-of-range'],
  ['a time after the year 9999', { updatedAt: 1e16 }, 'updatedAt out-of-range'],
  ['two files with one name', { files: [file, file] }, 'files[1].name duplicate'],
  ['a file without a name', { files: [{ ...file, name: ' ' }] }, 'files[0].name bad-format'],
  [
    'a pasted transcript',
    { files: [{ ...file, format: 'transcript' }] },
    'files[0].format out-of-range',
  ],
  ['a file without a page', { files: [{ ...file, pages: [] }] }, 'files[0].pages out-of-range'],
  [
    'two pages with one number',
    { files: [{ ...file, pages: [page, page] }] },
    'files[0].pages[1].number duplicate',
  ],
  [
    'the bytes of a file',
    { files: [{ ...file, bytes: 'JVBERi0' }] },
    'files[0].bytes unknown-field',
  ],
  ['a map of somebody else', { map: { ...map, madeBy: 'friend' } }, 'map.madeBy out-of-range'],
  ['the map of another topic', { map: sampleTopicMap(2) }, 'map.set.subject.id out-of-range'],
  [
    'a map with one source twice',
    { map: { ...map, sources: [...map.sources, ...map.sources] } },
    'map.sources[1].name duplicate',
  ],
])('refuses %s', (_name, change, problem) => {
  expect(problemsWith(change)).toEqual([problem]);
});

it('ties a map on its own to its topic', () => {
  expect(decode(topicMap(topicId(2)), map)).toEqual({
    ok: false,
    problems: [{ path: 'set.subject.id', code: 'out-of-range' }],
  });
});
