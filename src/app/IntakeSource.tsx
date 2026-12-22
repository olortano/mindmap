import { type ReactNode, useRef, useState } from 'react';
import { isOnDevice } from '../domain/tutor/provider';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { documentOf, isResting } from './intake-run';
import {
  documentText,
  isCancelled,
  receiverText,
  sourceFailureText,
  stopText,
} from './intake-text';
import type { Intake } from './use-intake';

interface IntakeSourceProps {
  readonly locale: Locale;
  readonly intake: Intake;
  readonly onOpenProvider: () => void;
}

export function IntakeSource({ locale, intake, onOpenProvider }: IntakeSourceProps) {
  const { work, draft, isOnline } = intake;
  const { run, refusal, question } = work;
  const provider = run.step === 'distilling' ? run.provider : intake.provider;
  const document = documentOf(run);
  const isBusy = !isResting(run);
  const [isPasting, setIsPasting] = useState(work.transcript !== '');
  const t = (key: MessageKey, values?: Record<string, string | number>) =>
    translate(locale, key, values);

  const isLocal = provider !== null && isOnDevice(provider);
  const isOffline = provider !== null && !isLocal && !isOnline;
  const name = provider === null ? '' : receiverText(provider, locale);
  const place = provider === null ? 'none' : isLocal ? 'device' : 'cloud';
  // With a set to work on, or while the model works, the card would only be in the way.
  const showsStart = provider === null && draft === null;
  const canPrepare = document !== null && provider !== null && !isBusy && question === null;

  const prepare = (
    <button
      type="button"
      className={run.step === 'finished' ? undefined : 'primary intake-prepare'}
      data-action="prepare-notes"
      aria-disabled={isOffline}
      onClick={intake.prepareNotes}
    >
      {t(prepareKey(run))}
    </button>
  );

  return (
    <section className="intake-card" aria-labelledby="source-title" data-run={run.step}>
      <div className="intake-heading">
        <h2 id="source-title">{t('intake.source.title')}</h2>
        {document !== null && (
          <span className="intake-document" data-document={document.format}>
            {documentText(document, locale)}
          </span>
        )}
      </div>
      <div className="intake-drop" data-compact={draft !== null}>
        <p className={draft === null ? undefined : 'hint'}>{t('intake.source.drop')}</p>
        <div className="intake-buttons">
          <button
            type="button"
            data-action="choose-file"
            aria-disabled={isBusy}
            onClick={intake.chooseFile}
          >
            {t('intake.source.add')}
          </button>
          <button
            type="button"
            data-action="paste-transcript"
            aria-disabled={isBusy}
            aria-expanded={isPasting}
            onClick={() => {
              if (!isBusy) setIsPasting(!isPasting);
            }}
          >
            {t('intake.source.paste')}
          </button>
          {!showsStart && (
            <button type="button" data-action="start-blank" onClick={intake.startBlank}>
              {t('intake.source.manual')}
            </button>
          )}
          {canPrepare && run.step === 'finished' && prepare}
        </div>
      </div>
      {isPasting && (
        <Transcript locale={locale} intake={intake} onClose={() => setIsPasting(false)} />
      )}
      {refusal !== null && (
        <div data-refusal={refusal.code}>
          <Alert>{sourceFailureText(refusal, locale)}</Alert>
        </div>
      )}
      <div className="intake-badges">
        <span className="badge intake-badge">
          <LockGlyph />
          {t('intake.source.filesStay')}
        </span>
        <span className="badge intake-badge" data-provider-place={place}>
          {place === 'device' && <LockGlyph />}
          {place === 'cloud' && <CloudGlyph />}
          {t(`intake.provider.${place}`, { name })}
        </span>
        {!showsStart && (
          <button
            type="button"
            className="quiet"
            data-action="open-provider"
            onClick={onOpenProvider}
          >
            {t(provider === null ? 'intake.noProvider.open' : 'intake.changeProvider')}
          </button>
        )}
      </div>

      <div role="status" className="intake-status">
        {run.step === 'reading' && <p>{t('intake.source.reading')}</p>}
        {run.step === 'arrived' && (
          <p className="visually-hidden">{t('intake.question.arrived')}</p>
        )}
        {run.step === 'finished' && <p className="intake-done">✓ {t('intake.finished')}</p>}
        {run.step === 'distilling' && (
          <p>
            <strong>{progressText(run.finished, run.total, locale)}</strong>{' '}
            {t('intake.progressText')}
          </p>
        )}
      </div>
      {run.step === 'distilling' && (
        <div className="intake-progress">
          <div
            role="progressbar"
            className="intake-progress-bar"
            aria-label={t('intake.step.2')}
            aria-valuemin={0}
            aria-valuemax={run.total}
            aria-valuenow={run.finished}
            aria-valuetext={progressText(run.finished, run.total, locale)}
            data-progress={`${run.finished}/${run.total}`}
          >
            <div style={{ width: `${(100 * run.finished) / run.total}%` }} />
          </div>
          <button type="button" data-action="cancel-notes" onClick={intake.cancelNotes}>
            {t('intake.cancel')}
          </button>
        </div>
      )}
      {run.step === 'stopped' && (
        <div data-stopped={run.failure.status === 'ai' ? run.failure.code : run.failure.status}>
          {isCancelled(run.failure) ? (
            <p role="status">{stopText(run.failure, locale)}</p>
          ) : (
            <Alert>{stopText(run.failure, locale)}</Alert>
          )}
        </div>
      )}

      {showsStart && (
        <div className="intake-start" data-no-provider>
          <h3>{t('intake.noProvider.title')}</h3>
          <p>{t('intake.noProvider.text')}</p>
          <div className="intake-buttons">
            <button
              type="button"
              className="primary"
              data-action="start-blank"
              onClick={intake.startBlank}
            >
              {t('intake.source.manual')}
            </button>
            <button
              type="button"
              className="quiet"
              data-action="open-provider"
              onClick={onOpenProvider}
            >
              {t('intake.noProvider.open')}
            </button>
          </div>
        </div>
      )}
      {provider !== null && !isBusy && run.step !== 'finished' && (
        <Notice kind={isOffline ? 'offline' : place}>
          {isOffline
            ? t('intake.notice.offline', { name })
            : isLocal
              ? t('intake.notice.device')
              : `${t('intake.notice.cloud', { name })} ${t('intake.notice.waits')}`}
        </Notice>
      )}
      {(question !== null || run.step === 'arrived') && (
        <Question locale={locale} intake={intake} />
      )}
      {canPrepare && run.step !== 'finished' && prepare}
    </section>
  );
}

function prepareKey(run: Intake['work']['run']): MessageKey {
  if (run.step === 'finished') return 'intake.prepareAgain';
  const hasParts = (run.step === 'stopped' || run.step === 'ready') && run.done.length > 0;
  return hasParts ? 'intake.resume' : 'intake.prepare';
}

/** The part being written, and not the number of finished ones. */
function progressText(finished: number, total: number, locale: Locale): string {
  return translate(locale, 'intake.progress', { part: Math.min(finished + 1, total), total });
}

function Notice({ kind, children }: { readonly kind: string; readonly children: ReactNode }) {
  return (
    <p className="intake-notice" data-notice={kind}>
      {kind === 'device' ? <LockGlyph /> : <CloudGlyph />}
      <span>{children}</span>
    </p>
  );
}

/** Asks in place, before anything that the student wrote disappears. */
function Question({ locale, intake }: { readonly locale: Locale; readonly intake: Intake }) {
  const { draft, review, work } = intake;
  const t = (key: MessageKey) => translate(locale, key);
  const kind = work.question ?? 'arrived';
  const consequence: MessageKey =
    draft?.appliedAt != null
      ? 'intake.question.applied'
      : review.ready === null
        ? 'intake.question.lostUnfinished'
        : 'intake.question.lost';
  return (
    <div
      role="alertdialog"
      className="intake-question"
      aria-labelledby="intake-question-title"
      aria-describedby="intake-question-text"
      tabIndex={-1}
      data-question={kind}
    >
      <h3 id="intake-question-title">{t(`intake.question.${kind}`)}</h3>
      <p id="intake-question-text">
        {t(consequence)}
        {kind === 'notes' && ` ${t('intake.question.asksAgain')}`}
      </p>
      <div className="intake-buttons">
        <button type="button" data-action="replace-set" onClick={intake.replace}>
          {t('intake.question.replace')}
        </button>
        <button type="button" data-action="keep-set" onClick={intake.keep}>
          {t('intake.question.keep')}
        </button>
      </div>
    </div>
  );
}

interface TranscriptProps {
  readonly locale: Locale;
  readonly intake: Intake;
  readonly onClose: () => void;
}

function Transcript({ locale, intake, onClose }: TranscriptProps) {
  const { transcript, run } = intake.work;
  const hasToWait = !isResting(run);
  const field = useRef<HTMLDivElement>(null);
  const t = (key: MessageKey) => translate(locale, key);

  /** The button that had the focus goes away with the field. */
  function close() {
    const card = field.current?.closest('section');
    card?.querySelector<HTMLElement>('[data-action="paste-transcript"]')?.focus();
    onClose();
  }

  return (
    <div ref={field} className="field intake-transcript">
      <label htmlFor="transcript">{t('intake.source.pasteLabel')}</label>
      <textarea
        id="transcript"
        className="text-field"
        data-action="transcript"
        rows={6}
        aria-describedby="transcript-hint"
        value={transcript}
        onChange={({ currentTarget }) => intake.writeTranscript(currentTarget.value)}
      />
      <p id="transcript-hint" className="hint">
        {t('intake.source.pasteHint')}
      </p>
      {hasToWait && (
        <p id="transcript-waits" className="hint">
          {t('intake.source.pasteWaits')}
        </p>
      )}
      <div className="intake-buttons">
        <button
          type="button"
          data-action="use-transcript"
          aria-disabled={hasToWait}
          aria-describedby={hasToWait ? 'transcript-waits' : undefined}
          onClick={() => {
            if (intake.takeTranscript()) close();
          }}
        >
          {t('intake.source.usePasted')}
        </button>
        <button
          type="button"
          className="quiet"
          data-action="cancel-transcript"
          onClick={() => {
            intake.dropTranscript();
            close();
          }}
        >
          {t('intake.source.cancelPaste')}
        </button>
      </div>
    </div>
  );
}

function LockGlyph() {
  return (
    <svg className="intake-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

function CloudGlyph() {
  return (
    <svg className="intake-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4.5 12.5a3 3 0 0 1-.3-6 4 4 0 0 1 7.7.8 2.7 2.7 0 0 1-.4 5.2z" />
    </svg>
  );
}
