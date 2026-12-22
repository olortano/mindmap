import { describe, expect, it } from 'vitest';
import { type KeyPress, type KeyTarget, matchShortcut, modHint } from './shortcuts';

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
  key,
  code: /^\d$/.test(key) ? `Digit${key}` : key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  repeat: false,
  isComposing: false,
  defaultPrevented: false,
  ...extra,
});

const inside = (...tags: string[]): KeyTarget => ({
  isContentEditable: false,
  closest: (selector: string) =>
    selector.split(', ').some((part) => tags.includes(part)) ? ({} as Element) : null,
});

const onPage = (key: string, extra?: Partial<KeyPress>) =>
  matchShortcut(press(key, extra), inside('div', 'body'), true, true);

it('opens a section with Command on macOS and Control elsewhere', () => {
  const map = { type: 'go', section: 'map' };
  const onNothing = (extra: Partial<KeyPress>, mac: boolean) =>
    matchShortcut(press('1', extra), null, mac, true);
  expect(onNothing({ metaKey: true }, true)).toEqual(map);
  expect(onNothing({ ctrlKey: true }, false)).toEqual(map);
  expect(onNothing({ ctrlKey: true }, true)).toBeNull();
  expect(onNothing({ metaKey: true }, false)).toBeNull();
  expect(onNothing({ metaKey: true, ctrlKey: true }, true)).toBeNull();
  expect([modHint('1', true), modHint('1', false)]).toEqual(['⌘1', 'Ctrl+1']);
});

it('numbers the sections in the order of the rail', () => {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  expect(keys.map((key) => onPage(key, { metaKey: true }))).toEqual([
    { type: 'go', section: 'map' },
    { type: 'go', section: 'review' },
    { type: 'go', section: 'tutor' },
    { type: 'go', section: 'organizer' },
    { type: 'go', section: 'intake' },
    { type: 'go', section: 'glossary' },
    { type: 'go', section: 'subjects' },
    { type: 'go', section: 'data' },
    null,
  ]);
});

it('rates with 1 to 4 and uses bare keys for the map and for hints', () => {
  expect(['1', '2', '3', '4', '5'].map((key) => onPage(key))).toEqual([
    { type: 'rate', rating: 'again' },
    { type: 'rate', rating: 'hard' },
    { type: 'rate', rating: 'good' },
    { type: 'rate', rating: 'easy' },
    null,
  ]);
  expect(onPage('Escape')).toEqual({ type: 'back' });
  expect(onPage('f')).toEqual({ type: 'focus' });
  expect(onPage('Z')).toEqual({ type: 'cover' });
  expect(onPage('h')).toEqual({ type: 'hint' });
  expect(onPage(' ')).toEqual({ type: 'reveal' });
  expect(onPage('a')).toBeNull();
});

it('moves with the arrows, Home and End', () => {
  const keys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
  expect(keys.map((key) => onPage(key))).toEqual(
    ['previous', 'next', 'parent', 'child', 'first', 'last'].map((step) => ({
      type: 'step',
      step,
    })),
  );
});

it('reads the digit row on layouts where it types symbols', () => {
  expect(onPage('&', { code: 'Digit1' })).toEqual({ type: 'rate', rating: 'again' });
  expect(onPage('é', { code: 'Digit2', metaKey: true })).toEqual({
    type: 'go',
    section: 'review',
  });
  expect(onPage('End', { code: 'Numpad1' })).toEqual({ type: 'step', step: 'last' });
});

describe('with single-key shortcuts turned off', () => {
  const off = (key: string, extra?: Partial<KeyPress>) =>
    matchShortcut(press(key, extra), inside('div', 'body'), true, false);

  it.each(['f', 'F', 'z', 'Z', 'h', 'H', '1', '2', '3', '4', ' '])('ignores "%s"', (key) => {
    expect(off(key)).toBeNull();
  });

  it('ignores the digit row on layouts where it types symbols', () => {
    expect(off('&', { code: 'Digit1' })).toBeNull();
  });

  it('keeps Escape, the arrows, Home, End and the section keys', () => {
    const keys = ['Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'];
    for (const key of keys) {
      expect(off(key)).not.toBeNull();
      expect(off(key)).toEqual(onPage(key));
    }
    for (const key of ['1', '2', '3', '4', '5', '6', '7', '8']) {
      expect(off(key, { metaKey: true })).toMatchObject({ type: 'go' });
    }
  });
});

it('repeats steps while the key is held, and nothing else', () => {
  expect(onPage('ArrowDown', { repeat: true })).toEqual({ type: 'step', step: 'next' });
  for (const key of ['1', 'z', 'h', ' ', 'Escape'])
    expect(onPage(key, { repeat: true })).toBeNull();
  expect(onPage('2', { repeat: true, metaKey: true })).toBeNull();
});

it.each<[string, Partial<KeyPress>]>([
  ['Shift', { shiftKey: true }],
  ['Alt', { altKey: true }],
  ['AltGr', { ctrlKey: true, altKey: true }],
  ['Command', { metaKey: true }],
  ['Control', { ctrlKey: true }],
  ['text composition', { isComposing: true }],
  ['an event something else handled', { defaultPrevented: true }],
])('leaves bare keys with %s alone', (_, extra) => {
  for (const key of ['z', 'f', 'h', ' ', 'ArrowDown', 'Escape'])
    expect(onPage(key, extra)).toBeNull();
});

describe('the element that has the focus', () => {
  it.each([['input:not([type="file"]):not([type="checkbox"])'], ['textarea'], ['select']])(
    'keeps every key while typing in %s',
    (tag) => {
      for (const key of ['1', 'z', 'h', ' ', 'Escape', 'ArrowDown']) {
        expect(matchShortcut(press(key), inside(tag), true, true)).toBeNull();
      }
      expect(matchShortcut(press('2', { metaKey: true }), inside(tag), true, true)).toBeNull();
    },
  );

  /** An element with this tag and type, matched against the simple selectors shortcuts use. */
  const field = (tag: string, type: string): KeyTarget => ({
    isContentEditable: false,
    closest: (selector: string) => {
      const matches = selector.split(', ').some((part) => {
        const [, name, rest = ''] = /^(\w+)(.*)$/.exec(part) ?? [];
        const excluded = [...rest.matchAll(/:not\(\[type="(\w+)"\]\)/g)].map(([, item]) => item);
        return name === tag && !excluded.includes(type);
      });
      return matches ? ({} as Element) : null;
    },
  });

  it.each([
    ['the Tutor question', 'textarea', ''],
    ['the API key', 'input', 'password'],
    ['the model name', 'input', 'text'],
  ])('keeps every key while typing %s', (_, tag, type) => {
    for (const key of ['1', '3', 'z', 'h', ' ', 'Escape', 'ArrowDown']) {
      expect(matchShortcut(press(key), field(tag, type), true, true)).toBeNull();
    }
    expect(matchShortcut(press('3', { metaKey: true }), field(tag, type), true, true)).toBeNull();
  });

  it('still rates while a checkbox has the focus', () => {
    expect(matchShortcut(press('3'), field('input', 'checkbox'), true, true)).toEqual({
      type: 'rate',
      rating: 'good',
    });
  });

  it('keeps every key while typing in editable text', () => {
    const editable = { ...inside('div'), isContentEditable: true };
    expect(matchShortcut(press('z'), editable, true, true)).toBeNull();
  });

  it.each([['button'], ['a'], ['summary'], ['input']])(
    'keeps Space, and only Space, on a %s',
    (tag) => {
      expect(matchShortcut(press(' '), inside('span', tag), true, true)).toBeNull();
      expect(matchShortcut(press('3'), inside('span', tag), true, true)).toEqual({
        type: 'rate',
        rating: 'good',
      });
    },
  );
});
