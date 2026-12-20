import type { RefObject } from 'react';
import { LOCALES, type Locale, translate } from '../i18n/translate';
import type { SavedData } from './session';
import { ariaModShortcut } from './shortcuts';
import { THEMES, type Theme } from './theme';

const LANGUAGE_NAMES = { pl: 'Polski', en: 'English' } satisfies Record<Locale, string>;

interface Controls {
  readonly theme: Theme;
  readonly hasParent: boolean;
  readonly onData: boolean;
  readonly onBack: () => void;
  readonly onOpenData: () => void;
  readonly onChoose: (preference: Partial<Pick<SavedData, 'locale' | 'theme'>>) => void;
}

interface TopBarProps {
  readonly locale: Locale;
  readonly title: string;
  readonly titleRef: RefObject<HTMLHeadingElement | null>;
  /** Null until the app is ready: nothing could be saved or opened yet. */
  readonly controls: Controls | null;
}

export function TopBar({ locale, title, titleRef, controls }: TopBarProps) {
  return (
    <header className="top-bar">
      {controls?.hasParent && (
        <button
          type="button"
          data-action="back"
          aria-keyshortcuts="Escape"
          onClick={controls.onBack}
        >
          <span aria-hidden="true">←</span> {translate(locale, 'nav.back')}
        </button>
      )}
      <h1 ref={titleRef} tabIndex={-1} title={title}>
        {title}
      </h1>
      {controls && (
        <div className="top-bar-controls">
          <fieldset className="toggle">
            <legend className="visually-hidden">{translate(locale, 'language.label')}</legend>
            {LOCALES.toReversed().map((option) => (
              <button
                key={option}
                type="button"
                lang={option}
                title={LANGUAGE_NAMES[option]}
                aria-pressed={option === locale}
                onClick={() => controls.onChoose({ locale: option })}
              >
                {option.toUpperCase()}
              </button>
            ))}
          </fieldset>
          <fieldset className="toggle">
            <legend className="visually-hidden">{translate(locale, 'theme.label')}</legend>
            {THEMES.map((option) => (
              <button
                key={option}
                type="button"
                data-theme-choice={option}
                aria-pressed={option === controls.theme}
                onClick={() => controls.onChoose({ theme: option })}
              >
                {translate(locale, `theme.${option}`)}
              </button>
            ))}
          </fieldset>
          <button
            type="button"
            data-action="open-data"
            aria-current={controls.onData ? 'page' : undefined}
            aria-keyshortcuts={ariaModShortcut('D')}
            onClick={controls.onOpenData}
          >
            {translate(locale, 'data.open')}
          </button>
        </div>
      )}
    </header>
  );
}
