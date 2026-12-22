import { describe, expect, it } from 'vitest';
import { type CivilDate, parseCivilDate } from '../calendar/civil-date';
import { type Duplicate, findDuplicates } from './duplicates';
import type { EntryDraft, OrganizerEntry } from './entry';

const day = (text: string): CivilDate => {
  const date = parseCivilDate(text);
  if (date === null) throw new Error(`Not a date: ${text}`);
  return date;
};
const draft = (note: string, date = '2026-06-15', other: Partial<EntryDraft> = {}): EntryDraft => ({
  subjectId: 'stats',
  kind: 'exam',
  note,
  date: day(date),
  time: null,
  weight: 60,
  ...other,
});
const saved = (id: string, entry: EntryDraft): OrganizerEntry => ({
  ...entry,
  id,
  isCompleted: false,
  updatedAt: 1,
});

/** For example `exact saved a`, `similar draft 0` or `new`. */
function describeMatch(duplicate: Duplicate | null | undefined): string {
  if (!duplicate) return 'new';
  const { match, of } = duplicate;
  return `${match} ${of.type} ${of.type === 'saved' ? of.entry.id : of.index}`;
}
const matches = (drafts: readonly EntryDraft[], entries: readonly OrganizerEntry[] = []) =>
  findDuplicates(drafts, entries).map(describeMatch);

describe('two assessments', () => {
  const law = { subjectId: 'law' };
  const none = { subjectId: null };
  const quiz = { kind: 'quiz' } as const;
  it.each<[string, EntryDraft, EntryDraft, string]>([
    ['the same', draft('Popyt'), draft('Popyt'), 'exact'],
    ['another case and no diacritics', draft('Łódź: Żółć'), draft('lodz zolc'), 'exact'],
    ['other punctuation', draft('Popyt - (część 1)'), draft('popyt,  część 1.'), 'exact'],
    ['another time and weight', draft('A', '2026-06-15', { weight: 1 }), draft('A'), 'exact'],
    ['the next day', draft('Popyt', '2026-06-16'), draft('Popyt'), 'similar'],
    [
      'the day before, in another month',
      draft('A', '2026-05-31'),
      draft('A', '2026-06-01'),
      'similar',
    ],
    ['two days later', draft('Popyt', '2026-06-17'), draft('Popyt'), 'new'],
    ['another kind', draft('Popyt', '2026-06-15', quiz), draft('Popyt'), 'similar'],
    ['another subject', draft('Popyt', '2026-06-15', law), draft('Popyt'), 'new'],
    ['a subject and none', draft('Popyt', '2026-06-15', none), draft('Popyt'), 'new'],
    ['no subject', draft('A', '2026-06-15', none), draft('A', '2026-06-15', none), 'exact'],
    ['another number', draft('Kolokwium 1'), draft('Kolokwium 2'), 'new'],
    ['no titles', draft(''), draft(''), 'exact'],
    ['no titles, the next day', draft('', '2026-06-16'), draft(''), 'similar'],
    ['no titles, another kind', draft('', '2026-06-15', quiz), draft(''), 'new'],
    ['only punctuation and no title', draft('...'), draft(''), 'exact'],
    ['one title', draft('Popyt'), draft(''), 'similar'],
    ['one title, the next day', draft('Popyt', '2026-06-16'), draft(''), 'new'],
    ['one title, another kind', draft('Popyt', '2026-06-15', quiz), draft(''), 'new'],
    ['one title, no subject', draft('A', '2026-06-15', none), draft('', '2026-06-15', none), 'new'],
  ])('with %s', (_, a, b, expected) => {
    const inFile = expected === 'new' ? 'new' : `${expected} draft 0`;
    const inApp = expected === 'new' ? 'new' : `${expected} saved a`;
    expect(matches([a, b])).toEqual(['new', inFile]);
    expect(matches([b, a])).toEqual(['new', inFile]);
    expect(matches([a], [saved('a', b)])).toEqual([inApp]);
    expect(matches([b], [saved('a', a)])).toEqual([inApp]);
  });
});

it('finds a completed one too', () => {
  expect(matches([draft('A')], [{ ...saved('a', draft('A')), isCompleted: true }])).toEqual([
    'exact saved a',
  ]);
});

describe('of several, it names', () => {
  it('an exact one before a similar one', () => {
    const near = saved('near', draft('A', '2026-06-16'));
    expect(matches([draft('A'), draft('A')], [near])).toEqual([
      'similar saved near',
      'exact draft 0',
    ]);
  });

  it('a saved one before a draft', () => {
    expect(matches([draft('A'), draft('A')], [saved('a', draft('A'))])).toEqual([
      'exact saved a',
      'exact saved a',
    ]);
    const near = saved('near', draft('A', '2026-06-16'));
    const quiz = draft('A', '2026-06-15', { kind: 'quiz' });
    expect(matches([quiz, draft('A')], [near])).toEqual([
      'similar saved near',
      'similar saved near',
    ]);
  });

  it('the closest day', () => {
    const entries = [
      saved('before', draft('A', '2026-06-14')),
      saved('quiz', draft('A', '2026-06-15', { kind: 'quiz' })),
    ];
    expect(matches([draft('A')], entries)).toEqual(['similar saved quiz']);
  });
});

it('checks a long list against many saved ones soon', () => {
  const drafts = Array.from({ length: 500 }, (_, index) => draft(`draft ${index}`));
  const entries = Array.from({ length: 2000 }, (_, index) =>
    saved(`${index}`, draft(`saved ${index}`)),
  );
  expect(new Set(matches(drafts, entries))).toEqual(new Set(['new']));
}, 2000);
