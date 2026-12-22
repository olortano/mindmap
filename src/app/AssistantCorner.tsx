import { type MouseEvent, useEffect, useRef } from 'react';
import { type Locale, translate } from '../i18n/translate';
import { Professor } from './Professor';
import type { ProfessorMood } from './tutor-state';

/** Long enough for the second click of most double-clicks. */
const CLOSE_DELAY_MS = 300;

interface AssistantCornerProps {
  readonly locale: Locale;
  readonly mood: ProfessorMood;
  readonly isOpen: boolean;
  readonly onToggle: () => void;
  readonly onExpand: () => void;
}

export function AssistantCorner({
  locale,
  mood,
  isOpen,
  onToggle,
  onExpand,
}: AssistantCornerProps) {
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(isOpen);
  useEffect(() => {
    // Closing took the focused control with it. A focus that is elsewhere on the screen stays there.
    if (wasOpen.current && !isOpen && document.activeElement === document.body) {
      button.current?.focus();
    }
    wasOpen.current = isOpen;
  }, [isOpen]);

  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(closing.current), []);

  /** `detail` counts the clicks of the mouse. It is 0 for a click made with the keyboard. */
  function onClick({ detail }: MouseEvent) {
    clearTimeout(closing.current);
    if (detail > 1) return;
    // Closing aborts the answer that is being written, so it waits for a possible double-click.
    if (isOpen && detail === 1) closing.current = setTimeout(onToggle, CLOSE_DELAY_MS);
    else onToggle();
  }

  return (
    <div className="corner">
      <button
        ref={button}
        type="button"
        className="professor"
        data-action="toggle-chat"
        aria-expanded={isOpen}
        onClick={onClick}
        onDoubleClick={onExpand}
      >
        <span className="visually-hidden">{translate(locale, 'tutor.open')}</span>
        <Professor locale={locale} mood={mood} />
      </button>
    </div>
  );
}
