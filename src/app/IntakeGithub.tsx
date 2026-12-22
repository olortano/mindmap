import { useRef, useState } from 'react';
import type { SignInCode } from '../github/sign-in';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { canCancel, isRunning } from './intake-delivery';
import { deliveryFailureText, deliveryText } from './intake-text';
import type { Intake } from './use-intake';

interface IntakeGithubProps {
  readonly locale: Locale;
  readonly intake: Intake;
}

export function IntakeGithub({ locale, intake }: IntakeGithubProps) {
  const { account, delivery, draft, obstacle } = intake;
  const t = (key: MessageKey) => translate(locale, key);
  const isConfirming = delivery.step === 'confirming';
  const isUnderWay = isRunning(delivery) || isConfirming;
  const isPublishing = isRunning(delivery) && !canCancel(delivery);
  const isUnavailable = obstacle === 'not-configured' || obstacle === 'offline';
  return (
    <section
      className="intake-card"
      // While it asks, the card takes the focus, so its name has to be the question.
      aria-labelledby={isConfirming ? 'github-confirm' : 'github-title'}
      aria-describedby={isConfirming ? 'github-what github-public' : undefined}
      tabIndex={-1}
      data-delivery={delivery.step}
      data-account={account}
    >
      <h2 id="github-title">{t('intake.github.title')}</h2>
      {delivery.step === 'waiting-for-approval' && (
        <DeviceCode key={delivery.code.userCode} locale={locale} code={delivery.code} />
      )}
      <p
        role="status"
        className={delivery.step === 'sent' ? 'intake-done' : undefined}
        data-sending={delivery.step === 'sending' ? delivery.at : undefined}
      >
        {deliveryText(delivery, locale)}
      </p>
      {delivery.step === 'sent' && (
        <a
          className="link"
          href={delivery.url}
          target="_blank"
          rel="noreferrer"
          data-pull-request={delivery.number}
        >
          {delivery.url}
        </a>
      )}
      {delivery.step === 'failed' && (
        <div data-delivery-failure={delivery.code}>
          <Alert>{deliveryFailureText(delivery.code, draft?.appliedAt != null, locale)}</Alert>
        </div>
      )}
      {isConfirming && (
        <>
          <h3 id="github-confirm">{t('intake.github.confirm')}</h3>
          <p id="github-what">{t('intake.github.what')}</p>
        </>
      )}
      <p id="github-public" className={isConfirming ? undefined : 'hint'}>
        {t('intake.github.public')}
      </p>
      {isConfirming && (
        <div className="intake-buttons">
          <button
            type="button"
            className="primary"
            data-action="send-publicly"
            aria-disabled={obstacle !== null}
            onClick={intake.send}
          >
            {t('intake.github.send')}
          </button>
          <button type="button" data-action="cancel-delivery" onClick={intake.cancelDelivery}>
            {t('intake.github.cancel')}
          </button>
        </div>
      )}
      {delivery.step === 'failed' && (
        <div className="intake-buttons">
          <button
            type="button"
            data-action="retry-delivery"
            aria-disabled={obstacle !== null}
            onClick={intake.send}
          >
            {t('intake.github.retry')}
          </button>
        </div>
      )}
      {isRunning(delivery) && (
        <div className="intake-buttons">
          <button
            type="button"
            data-action="cancel-delivery"
            aria-disabled={isPublishing}
            aria-describedby={isPublishing ? 'github-publishing' : undefined}
            onClick={intake.cancelDelivery}
          >
            {t('intake.github.cancel')}
          </button>
        </div>
      )}
      {isPublishing && (
        <p id="github-publishing" className="hint">
          {t('intake.github.publishing')}
        </p>
      )}
      {intake.isGithubConfigured && !isUnavailable && !isUnderWay && (
        <p className="hint">{t(`intake.account.${account}`)}</p>
      )}
      {account === 'unavailable' && !isUnderWay && (
        <div className="intake-buttons">
          <button type="button" data-action="check-account" onClick={intake.checkAccount}>
            {t('intake.github.checkAgain')}
          </button>
        </div>
      )}
      {account === 'signed-in' && !isUnderWay && (
        <>
          <div className="intake-buttons">
            <button
              type="button"
              data-action="disconnect-github"
              aria-describedby="disconnect-text"
              onClick={intake.disconnect}
            >
              {t('intake.github.disconnect')}
            </button>
          </div>
          <p id="disconnect-text" className="hint">
            {t('intake.github.disconnectText')}
          </p>
        </>
      )}
    </section>
  );
}

function DeviceCode({ locale, code }: { readonly locale: Locale; readonly code: SignInCode }) {
  const shown = useRef<HTMLElement>(null);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'selected'>('idle');

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code.userCode);
      setCopy('copied');
    } catch {
      if (shown.current !== null) getSelection()?.selectAllChildren(shown.current);
      setCopy('selected');
    }
  }

  return (
    <div className="device-code">
      <p>{translate(locale, 'intake.github.codeText')}</p>
      <div className="intake-buttons">
        <code ref={shown} data-user-code>
          {code.userCode}
        </code>
        <button type="button" data-action="copy-code" onClick={copyCode}>
          {translate(locale, 'intake.github.copy')}
        </button>
      </div>
      <p role="status" className="hint" data-copy={copy}>
        {copy !== 'idle' && translate(locale, `intake.github.${copy}`)}
      </p>
      <a
        className="link"
        href={code.verificationUri}
        target="_blank"
        rel="noreferrer"
        data-action="open-device-page"
      >
        {translate(locale, 'intake.github.openPage')}
      </a>
    </div>
  );
}
