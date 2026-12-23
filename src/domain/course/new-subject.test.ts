import { expect, it } from 'vitest';
import { decodeSubject } from '../knowledge/decode-subject';
import { newSubject } from './new-subject';

const DESCRIPTION = { pl: 'Własny przedmiot.', en: 'A subject of your own.' };
const API_KEY = `sk-proj-${'Ab1'.repeat(12)}`;

it('is a valid subject with nothing but the root of its map', () => {
  const title = { pl: 'Mikroekonomia II', en: 'Mikroekonomia II' };
  const subject = newSubject('  Mikroekonomia II \n', DESCRIPTION, []);
  expect(subject).toEqual({
    id: 'mikroekonomia-ii',
    title,
    description: DESCRIPTION,
    mindMap: { nodes: [{ id: 'root', label: title, parentId: null }] },
    topics: [],
    glossary: [],
    exercises: [],
  });
  expect(decodeSubject(subject)).toEqual(subject);
});

it('takes an id that is free, also for a name without a Latin letter', () => {
  const idOf = (name: string, takenIds: readonly string[]) =>
    decodeSubject(newSubject(name, DESCRIPTION, takenIds)).id;
  expect(idOf('Fizyka', ['fizyka', 'fizyka-2'])).toBe('fizyka-3');
  expect(idOf('物理', ['subject'])).toBe('subject-2');
});

it('keeps no API key', () => {
  const subject = newSubject(`Fizyka ${API_KEY}`, { pl: API_KEY, en: 'a' }, []);
  expect(decodeSubject(subject).title.pl).toBe('Fizyka [REDACTED]');
  expect(JSON.stringify(subject).toLowerCase()).not.toContain('ab1ab1');
});
