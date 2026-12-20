import { type Locale, translate } from '../i18n/translate';
import { KeyHint } from './KeyHint';
import { SECTIONS, type Section } from './sections';
import { ariaModShortcut, IS_MAC, modHint } from './shortcuts';

interface NavRailProps {
  readonly locale: Locale;
  readonly current: Section | null;
  readonly isAvailable: (section: Section) => boolean;
  readonly onGo: (section: Section) => void;
}

export function NavRail({ locale, current, isAvailable, onGo }: NavRailProps) {
  return (
    <div className="rail">
      <p className="brand">MindMap</p>
      {current !== null && (
        <nav aria-label={translate(locale, 'nav.label')}>
          {SECTIONS.map((section, index) => (
            <button
              key={section}
              type="button"
              className="rail-item"
              data-action={`go-${section}`}
              aria-current={section === current ? 'page' : undefined}
              aria-disabled={!isAvailable(section)}
              aria-keyshortcuts={ariaModShortcut(String(index + 1))}
              onClick={() => onGo(section)}
            >
              {translate(locale, `nav.${section}`)}
              <KeyHint>{modHint(String(index + 1), IS_MAC)}</KeyHint>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
