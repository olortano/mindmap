import type { UnreadLine } from '../domain/organizer/dated-lines';
import { isOnDevice } from '../domain/tutor/provider';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { type ImportPanel, linesForAi } from './calendar-panel';
import { receiverText } from './intake-text';
import type { CalendarControls } from './use-calendar-panel';

const PROBLEMS = {
  'no-date': 'import.problem.no-date',
  'bad-date': 'quickAdd.badDate',
  'several-dates': 'import.problem.several-dates',
  'weekday-mismatch': 'quickAdd.weekdayMismatch',
  'bad-time': 'import.problem.bad-time',
  'bad-weight': 'import.problem.bad-weight',
} satisfies Record<UnreadLine['problem'], MessageKey>;

interface UnreadLinesProps {
  readonly locale: Locale;
  readonly panel: ImportPanel;
  readonly controls: CalendarControls;
}

export function UnreadLines({ locale, panel, controls }: UnreadLinesProps) {
  const { unread, ai } = panel;
  const t = (key: MessageKey, values?: Record<string, string | number>) =>
    translate(locale, key, values);
  if (unread.length === 0 && ai.name !== 'done') return null;
  return (
    <section className="unread" aria-labelledby="unread-title" data-ai-step={ai.name}>
      <h3 id="unread-title">{t('import.unread', { count: unread.length })}</h3>
      {unread.length > 0 && (
        <>
          <p className="hint">{t('import.unreadHint')}</p>
          <ul>
            {unread.map(({ number, text, problem }) => (
              <li
                key={number}
                className="unread-line"
                data-unread-line={number}
                data-problem={problem}
              >
                <p>
                  <span className="row-meta">{t('import.line', { line: number })} ·</span>{' '}
                  {text.trim()}
                </p>
                <p className="row-meta">▲ {t(PROBLEMS[problem])}</p>
              </li>
            ))}
          </ul>
        </>
      )}
      <AiOffer locale={locale} panel={panel} controls={controls} />
    </section>
  );
}

function AiOffer({ locale, panel, controls }: UnreadLinesProps) {
  const { ai, step } = panel;
  const { provider, isOnline, onPanel, readWithAi } = controls;
  const t = (key: MessageKey, values?: Record<string, string | number>) =>
    translate(locale, key, values);
  if (provider === null) return null;
  const place = isOnDevice(provider) ? 'device' : isOnline ? 'cloud' : 'offline';
  const count = linesForAi(panel).length;
  const isAsking = ai.name === 'asking';
  return (
    <div className="unread-ai">
      {ai.name === 'failed' && <Alert>{t(`tutor.failure.${ai.code}`)}</Alert>}
      {ai.name === 'unusable' && <Alert>{t('import.ai.unusable')}</Alert>}
      <div role="status">
        {isAsking && <p>{t('import.ai.asking')}</p>}
        {ai.name === 'done' && (
          <p>{ai.count === 0 ? t('import.ai.none') : t('import.ai.done', { count: ai.count })}</p>
        )}
      </div>
      {isAsking && (
        <button
          type="button"
          data-action="cancel-ai"
          onClick={() => onPanel({ type: 'cancel-ai' })}
        >
          {t('import.ai.cancel')}
        </button>
      )}
      {!isAsking && count > 0 && (
        <>
          <p id="unread-ai-place" className="hint" data-provider-place={place}>
            {t(`import.ai.${place}`, { name: receiverText(provider, locale) })}
          </p>
          <button
            type="button"
            data-action="read-with-ai"
            aria-describedby="unread-ai-place"
            aria-disabled={place === 'offline' || step.name === 'saving'}
            onClick={readWithAi}
          >
            {t('import.ai.read', { count })}
          </button>
        </>
      )}
    </div>
  );
}
