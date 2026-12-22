import { useEffect, useRef } from 'react';
import { type Locale, translate } from '../i18n/translate';
import { Professor } from './Professor';
import type { ProfessorMood } from './tutor-state';

interface AssistantCornerProps {
  readonly locale: Locale;
  readonly mood: ProfessorMood;
  readonly isOpen: boolean;
  /** Null when the Professor has nothing to say. */
  readonly bubble: string | null;
  readonly onToggle: () => void;
}

export function AssistantCorner({ locale, mood, isOpen, bubble, onToggle }: AssistantCornerProps) {
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(isOpen);
  useEffect(() => {
    // Closing took the focused control with it. A focus that is elsewhere on the screen stays there.
    if (wasOpen.current && !isOpen && document.activeElement === document.body) {
      button.current?.focus();
    }
    wasOpen.current = isOpen;
  }, [isOpen]);

  return (
    <div className="corner">
      {bubble !== null && <p className="bubble">{bubble}</p>}
      <button
        ref={button}
        type="button"
        className="professor"
        data-action="toggle-chat"
        aria-expanded={isOpen}
        onClick={onToggle}
      >
        <span className="visually-hidden">{translate(locale, 'tutor.open')}</span>
        <Professor locale={locale} mood={mood} />
      </button>
    </div>
  );
}
