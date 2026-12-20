import { useEffect, useEffectEvent } from 'react';
import { RATINGS, type Rating } from '../domain/fsrs/fsrs-state';

export type Shortcut =
  | { readonly type: 'data' }
  | { readonly type: 'back' }
  | { readonly type: 'rate'; readonly rating: Rating };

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

/**
 * `mac` selects the modifier: Command on macOS, Control elsewhere. Letters and digits always need it,
 * because WCAG 2.1.4 rules out shortcuts that speech input can trigger by accident.
 */
export function matchShortcut(press: KeyPress, mac: boolean): Shortcut | null {
  if (press.defaultPrevented || press.repeat || press.isComposing) return null;
  // AltGr reports Control plus Alt, so Polish letters typed with it end here too.
  if (press.altKey || press.shiftKey) return null;
  if (!press.metaKey && !press.ctrlKey) return press.key === 'Escape' ? { type: 'back' } : null;
  if (press.metaKey !== mac || press.ctrlKey === mac) return null;

  if (press.key.toLowerCase() === 'd') return { type: 'data' };
  const digit = digitOf(press);
  const rating = digit === null ? undefined : RATINGS[digit - 1];
  return rating === undefined ? null : { type: 'rate', rating };
}

/** The code covers layouts such as AZERTY, where the digit row types symbols without Shift. */
function digitOf({ key, code }: KeyPress): number | null {
  const digit = /^[1-9]$/.exec(key)?.[0] ?? /^Digit([1-9])$/.exec(code)?.[1];
  return digit === undefined ? null : Number(digit);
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
    if (isTyping(event.target)) return;
    const shortcut = matchShortcut(event, IS_MAC);
    if (shortcut !== null && onShortcut(shortcut)) event.preventDefault();
  });
  useEffect(() => {
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('input:not([type="file"]), textarea, select'))
  );
}
