import { expect, it } from 'vitest';
import {
  FIRST_SELECTION,
  fieldCandidates,
  neighbourOf,
  openPlace,
  positionOf,
  tabAfter,
  withItem,
} from './intake-places';

const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

it('opens the tab and the item of a problem and remembers the other tabs', () => {
  const card = withItem(FIRST_SELECTION, 'flashcards', 'b');
  const term = openPlace(card, { tab: 'glossary', itemId: 'x', field: 'term.pl' });
  expect(term).toMatchObject({ tab: 'glossary', items: { flashcards: 'b', glossary: 'x' } });
  const subject = openPlace(withItem(term, 'map', 't'), {
    tab: 'subject',
    itemId: null,
    field: '',
  });
  expect(subject).toMatchObject({ tab: 'map', items: { map: null, glossary: 'x' } });
});

it('shows the first item when the selected one is gone', () => {
  expect(positionOf(items, 'c')).toBe(2);
  expect(positionOf(items, 'gone')).toBe(0);
  expect(positionOf([], 'gone')).toBe(-1);
});

it('moves to the neighbour of a removed item', () => {
  expect(neighbourOf(items, 'a')).toBe('b');
  expect(neighbourOf(items, 'c')).toBe('b');
  expect(neighbourOf([{ id: 'a' }], 'a')).toBeNull();
});

it('walks around the tabs with the arrow keys only', () => {
  expect(tabAfter('map', 'ArrowRight')).toBe('flashcards');
  expect(tabAfter('map', 'ArrowLeft')).toBe('exercises');
  expect(tabAfter('exercises', 'ArrowRight')).toBe('map');
  expect(tabAfter('glossary', 'Home')).toBe('map');
  expect(tabAfter('glossary', 'End')).toBe('exercises');
  expect(tabAfter('glossary', 'a')).toBeNull();
});

it('finds the closest field that the editor has', () => {
  expect(fieldCandidates('question.pl')[0]).toBe('question.pl');
  expect(fieldCandidates('question')).toContain('question.pl');
  expect(fieldCandidates('sourceRef.type')).toContain('sourceRef.note');
  expect(fieldCandidates('parameters[2]')).toContain('parameters[2].name');
  expect(fieldCandidates('')).toEqual([]);
});
