import type { ReactNode } from 'react';
import { isOnDevice, type ProviderSettings } from '../domain/tutor/provider';
import { type Locale, translate } from '../i18n/translate';
import { receiverText } from './intake-text';
import { Notice } from './Notice';

export type ProviderPlace = 'device' | 'cloud' | 'offline';

interface ModelActionProps {
  readonly locale: Locale;
  readonly provider: ProviderSettings;
  readonly isOnline: boolean;
  readonly action: string;
  readonly label: string;
  readonly isPrimary?: boolean;
  /** Why the button waits, or what else there is to know before pressing it. */
  readonly isDisabled: boolean;
  readonly children?: ReactNode;
  /** Who gets what. The name is that of the receiver. */
  readonly noticeOf: (place: ProviderPlace, name: string) => string;
  readonly onAct: () => void;
  readonly onOpenProvider: () => void;
}

/** Says who gets the text before the button that sends it. */
export function ModelAction(props: ModelActionProps) {
  const { locale, provider, isOnline, action, label, isPrimary = false, isDisabled } = props;
  const { children, noticeOf, onAct, onOpenProvider } = props;
  const name = receiverText(provider, locale);
  const place = isOnDevice(provider) ? 'device' : isOnline ? 'cloud' : 'offline';
  const receiverId = `${action}-receiver`;
  return (
    <div className="topic-maker">
      <div className="intake-buttons">
        <button
          type="button"
          className={isPrimary ? 'primary' : undefined}
          data-action={action}
          aria-describedby={receiverId}
          aria-disabled={isDisabled || place === 'offline'}
          onClick={onAct}
        >
          {label}
        </button>
        <span className="badge intake-badge" data-provider-place={place}>
          {translate(locale, `intake.provider.${place === 'device' ? 'device' : 'cloud'}`, {
            name,
          })}
        </span>
        <button
          type="button"
          className="quiet"
          data-action="open-provider"
          onClick={onOpenProvider}
        >
          {translate(locale, 'intake.changeProvider')}
        </button>
      </div>
      <div id={receiverId}>
        {children}
        <Notice kind={place}>{noticeOf(place, name)}</Notice>
      </div>
    </div>
  );
}
