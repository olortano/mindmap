import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import type { Intake } from './use-intake';

interface IntakeResultProps {
  readonly locale: Locale;
  readonly intake: Intake;
  readonly onGo: (section: 'map' | 'review') => void;
}

/** What came of "Study locally now" and of the export. */
export function IntakeResult({ locale, intake, onGo }: IntakeResultProps) {
  const { applying, exporting } = intake;
  const t = (key: MessageKey) => translate(locale, key);
  const isShown = applying !== 'idle' || exporting !== 'idle';
  return (
    <div
      className={isShown ? 'intake-card' : 'intake-no-result'}
      data-applying={applying}
      data-exporting={exporting}
    >
      <div role="status">
        {applying === 'saving' && <p>{t('intake.applied.saving')}</p>}
        {applying === 'done' && (
          <>
            <p className="intake-done">✓ {t('intake.applied.done')}</p>
            <p className="hint">{t('intake.applied.text')}</p>
          </>
        )}
      </div>
      {applying === 'failed' && <Alert>{t('intake.applied.failed')}</Alert>}
      {applying === 'done' && (
        <div className="intake-buttons">
          <button
            type="button"
            className="primary"
            data-action="open-applied-map"
            onClick={() => onGo('map')}
          >
            {t('intake.openMap')}
          </button>
          <button type="button" data-action="study-flashcards" onClick={() => onGo('review')}>
            {t('intake.openFlashcards')}
          </button>
        </div>
      )}
      <div role="status">
        {exporting === 'saving' && <p>{t('intake.exported.saving')}</p>}
        {exporting === 'saved' && (
          <>
            <p className="intake-done">✓ {t('intake.exported.saved')}</p>
            <p className="hint">{t('intake.exported.text')}</p>
          </>
        )}
      </div>
      {exporting === 'failed' && <Alert>{t('intake.exported.failed')}</Alert>}
    </div>
  );
}
