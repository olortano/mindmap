import { useEffect, useEffectEvent } from 'react';
import { RATINGS, type Rating } from '../domain/fsrs/fsrs-state';
import type { Step } from '../domain/knowledge/outline';
import { SECTIONS, type Section } from './sections';

export type Shortcut =
  | { readonly type: 'go'; readonly section: Section }
  | { readonly type: 'back' }
  | { readonly type: 'rate'; readonly rating: Rating }
  | { readonly type: 'focus' }
  | { readonly type: 'cover' }
  | { readonly type: 'reveal' }
  | { readonly type: 'step'; readonly step: Step };

export interface KeyPress {
  readonly key: string;
  readonly code: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat: boolean;
  readonly isComposing: boolean;
  readonly defaultPrevented: boolean;
}

export type KeyTarget = Pick<HTMLElement, 'closest' | 'isContentEditable'>;

const BARE_KEYS: ReadonlyMap<string, Shortcut> = new Map([
  ['escape', { type: 'back' }],
  ['f', { type: 'focus' }],
  ['z', { type: 'cover' }],
  [' ', { type: 'reveal' }],
  ['arrowup', { type: 'step', step: 'previous' }],
  ['arrowdown', { type: 'step', step: 'next' }],
  ['arrowleft', { type: 'step', step: 'parent' }],
  ['arrowright', { type: 'step', step: 'child' }],
  ['home', { type: 'step', step: 'first' }],
  ['end', { type: 'step', step: 'last' }],
]);

export function matchShortcut(
  press: KeyPress,
  target: KeyTarget | null,
  mac: boolean,
): Shortcut | null {
  if (press.defaultPrevented || press.isComposing) return null;
  // AltGr reports Control plus Alt, so Polish letters typed with it end here too.
  if (press.altKey || press.shiftKey) return null;
  const shortcut = press.metaKey || press.ctrlKey ? matchWithMod(press, mac) : matchBare(press);
  if (shortcut === null || !isAllowedOn(target, shortcut)) return null;
  return press.repeat && shortcut.type !== 'step' ? null : shortcut;
}

function matchWithMod(press: KeyPress, mac: boolean): Shortcut | null {
  if (press.metaKey !== mac || press.ctrlKey === mac) return null;
  const section = SECTIONS[digitOf(press) - 1];
  return section === undefined ? null : { type: 'go', section };
}

function matchBare(press: KeyPress): Shortcut | null {
  const rating = RATINGS[digitOf(press) - 1];
  if (rating !== undefined) return { type: 'rate', rating };
  return BARE_KEYS.get(press.key.toLowerCase()) ?? null;
}

/** Typing always wins, and so does the click that Space makes on a focused control. */
function isAllowedOn(target: KeyTarget | null, shortcut: Shortcut): boolean {
  if (target === null) return true;
  if (target.isContentEditable) return false;
  if (target.closest('input:not([type="file"]), textarea, select') !== null) return false;
  return shortcut.type !== 'reveal' || target.closest('button, a, summary, input') === null;
}

/**
 * 0 when the key is not a digit. The code covers layouts such as AZERTY, where the digit row types
 * symbols without Shift.
 */
function digitOf({ key, code }: KeyPress): number {
  return Number(/^[1-9]$/.exec(key)?.[0] ?? /^Digit([1-9])$/.exec(code)?.[1] ?? 0);
}

/** The `aria-keyshortcuts` value for a key with the main modifier of every platform. */
export function ariaModShortcut(key: string): string {
  return `Meta+${key} Control+${key}`;
}

export function modHint(key: string, mac: boolean): string {
  return mac ? `⌘${key}` : `Ctrl+${key}`;
}

export const IS_MAC = /mac/i.test(navigator.userAgent);

/** `onShortcut` returns whether it acted; only then is the browser's own reaction stopped. */
export function useShortcuts(onShortcut: (shortcut: Shortcut) => boolean): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target instanceof HTMLElement ? event.target : null;
    const shortcut = matchShortcut(event, target, IS_MAC);
    if (shortcut !== null && onShortcut(shortcut)) event.preventDefault();
  });
  useEffect(() => {
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
