import { type Locale, translate } from '../i18n/translate';
import { KeyHint } from './KeyHint';

interface PanelBarProps {
  readonly locale: Locale;
  /** Null when only the ground lies behind the screen. */
  readonly onBack: (() => void) | null;
  readonly onClose: () => void;
}

/** The way out of every screen but the ground. */
export function PanelBar({ locale, onBack, onClose }: PanelBarProps) {
  return (
    <div className="panel-bar">
      {onBack !== null && (
        <button type="button" className="quiet-button" data-action="back" onClick={onBack}>
          <span aria-hidden="true">←</span> {translate(locale, 'nav.back')}
        </button>
      )}
      <button
        type="button"
        className="close-panel"
        data-action="close-panel"
        aria-label={translate(locale, 'nav.close')}
        aria-keyshortcuts="Escape"
        onClick={onClose}
      >
        <KeyHint>esc</KeyHint> <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}
