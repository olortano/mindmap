import { expect, it } from 'vitest';
import { type KeyPress, matchShortcut, modHint } from './shortcuts';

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

const mod = { metaKey: true };

it('uses Command on macOS and Control elsewhere', () => {
  expect(matchShortcut(press('d', { metaKey: true }), true)).toEqual({ type: 'data' });
  expect(matchShortcut(press('d', { ctrlKey: true }), false)).toEqual({ type: 'data' });
  expect(matchShortcut(press('d', { ctrlKey: true }), true)).toBeNull();
  expect(matchShortcut(press('d', { metaKey: true }), false)).toBeNull();
  expect(matchShortcut(press('d', { metaKey: true, ctrlKey: true }), true)).toBeNull();
  expect([modHint('1', true), modHint('1', false)]).toEqual(['⌘1', 'Ctrl+1']);
});

it('maps Escape to back and Mod with 1 to 4 to the ratings in order', () => {
  expect(matchShortcut(press('Escape'), true)).toEqual({ type: 'back' });
  const ratings = ['1', '2', '3', '4'].map((key) => matchShortcut(press(key, mod), true));
  expect(ratings).toEqual(
    ['again', 'hard', 'good', 'easy'].map((rating) => ({ type: 'rate', rating })),
  );
  expect(matchShortcut(press('5', mod), true)).toBeNull();
});

it('never reacts to a letter or digit alone', () => {
  for (const key of ['1', '4', 'd']) expect(matchShortcut(press(key), true)).toBeNull();
});

it('reads the digit row on layouts where it types symbols', () => {
  expect(matchShortcut(press('&', { code: 'Digit1', ...mod }), true)).toEqual({
    type: 'rate',
    rating: 'again',
  });
  expect(matchShortcut(press('End', { code: 'Numpad1', ...mod }), true)).toBeNull();
});

it.each<[string, Partial<KeyPress>]>([
  ['Shift', { shiftKey: true }],
  ['Alt', { altKey: true }],
  ['AltGr', { ctrlKey: true, altKey: true }],
  ['a held key', { repeat: true }],
  ['text composition', { isComposing: true }],
  ['an event something else handled', { defaultPrevented: true }],
])('ignores %s', (_, extra) => {
  for (const mac of [true, false]) {
    const modifier = mac ? { metaKey: true } : { ctrlKey: true };
    expect(matchShortcut(press('1', { ...modifier, ...extra }), mac)).toBeNull();
    expect(matchShortcut(press('Escape', extra), mac)).toBeNull();
  }
});
