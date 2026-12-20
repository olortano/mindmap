import { expect, it } from 'vitest';
import { sampleSubject } from '../../testing/sample-subject';
import { decodeSubject } from './decode-subject';

it('accepts a subject that uses every field', () => {
  expect(decodeSubject(sampleSubject())).toEqual(sampleSubject());
});

it.each<[string, unknown, string]>([
  ['id', 'a'.repeat(65), 'id: bad-format'],
  ['id', 'two--dashes', 'id: bad-format'],
  ['title', { pl: 'Fizyka' }, 'title.en: missing'],
  ['mindMap.nodes', [], 'mindMap.nodes: out-of-range'],
  ['mindMap.nodes.1.parentId', undefined, 'mindMap.nodes[1].parentId: missing'],
  ['mindMap.nodes.1.topicId', null, 'mindMap.nodes[1].topicId: wrong-type'],
  ['topics.0.glossaryIds.0', 7, 'topics[0].glossaryIds[0]: wrong-type'],
  ['topics.0.sourceRef.type', 'slides', 'topics[0].sourceRef.type: out-of-range'],
  ['topics.0.sourceRef.url', 'javascript:alert(1)', 'topics[0].sourceRef.url: bad-format'],
  ['glossary.0.definition.en', '\n', 'glossary[0].definition.en: bad-format'],
  ['exercises.0.parameters', [], 'exercises[0].parameters: out-of-range'],
  ['exercises.0.parameters.0.name', '2x', 'exercises[0].parameters[0].name: bad-format'],
  ['exercises.0.parameters.0.min', 10.5, 'exercises[0].parameters[0].min: wrong-type'],
  ['exercises.0.parameters.0.max', 10, 'exercises[0].parameters[0].max: out-of-range'],
  ['exercises.0.parameters.0.step', 7, 'exercises[0].parameters[0].step: out-of-range'],
  ['exercises.0.parameters.1.step', 0, 'exercises[0].parameters[1].step: out-of-range'],
  ['exercises.0.answer.formula', 'x'.repeat(501), 'exercises[0].answer.formula: bad-format'],
  ['exercises.0.answer.tolerance.value', 1, 'exercises[0].answer.tolerance.value: out-of-range'],
])('rejects %s set to %j', (path, value, problem) => {
  const data = JSON.parse(JSON.stringify(sampleSubject()));
  const keys = path.split('.');
  const last = keys.pop() ?? '';
  const parent = keys.reduce((node, key) => node[key], data);
  if (value === undefined) delete parent[last];
  else parent[last] = value;
  expect(() => decodeSubject(data)).toThrow(`Invalid subject. ${problem}`);
});
