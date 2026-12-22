import { type KeyboardEvent, type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react';
import type { StudySubject } from '../domain/kb-intake/study-set';
import type { ProviderSettings } from '../domain/tutor/provider';
import type { TutorData } from '../domain/tutor/thread';
import { type Locale, translate } from '../i18n/translate';
import { Conversation } from './Conversation';
import { Icon } from './Icon';
import { ProviderView, providerLabel } from './ProviderView';
import {
  currentThread,
  formAccount,
  keyStatusOf,
  type TutorAction,
  type TutorScreen,
  type TutorView,
} from './tutor-state';
import type { TutorControls } from './use-tutor';

/** The one conversation, for the panel over a screen and for the page of its own. */
export interface ChatProps {
  readonly locale: Locale;
  /** Null when the app has no subject at all. */
  readonly subject: StudySubject | null;
  readonly tutor: TutorData;
  readonly screen: TutorScreen;
  readonly controls: TutorControls;
  readonly onAction: (action: TutorAction) => void;
  readonly onSubject: (subject: StudySubject) => void;
  readonly onAddMaterial: () => void;
  readonly onClose: () => void;
  readonly onEscape: () => void;
}

interface ChatRoot {
  readonly ref: RefObject<HTMLDivElement | null>;
  readonly tabIndex: -1;
  readonly onKeyDown: (event: KeyboardEvent) => void;
}

/** For the element around all of the chat: where the focus goes and what the keys do there. */
export function useChatRoot({ screen: { view }, controls, onEscape }: ChatProps): ChatRoot {
  const { status } = controls;
  const root = useRef<HTMLDivElement>(null);
  const shownView = useRef<TutorView | null>(null);
  useLayoutEffect(() => {
    // Also when the composer goes away, because a key turned out to be missing.
    const isLost = document.activeElement === document.body;
    if (shownView.current === view && (status === 'ready' || !isLost)) return;
    const isOpening = shownView.current === null;
    shownView.current = view;
    const question = isOpening ? root.current?.querySelector('textarea') : null;
    (question ?? root.current?.querySelector<HTMLElement>('[data-view-title]'))?.focus();
    // A question that was half typed goes on at its end.
    question?.setSelectionRange(question.value.length, question.value.length);
  }, [view, status]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      // The app leaves Escape alone in a text field, but here it closes the chat from anywhere.
      event.preventDefault();
      onEscape();
    } else if (!event.metaKey && !event.ctrlKey) {
      // The keys that rate, cover or move belong to the screen under the panel.
      event.stopPropagation();
    }
  }

  // WebKit does not focus a clicked button, so the root takes the focus and the keys that follow.
  return { ref: root, tabIndex: -1, onKeyDown };
}

interface ProviderLineProps {
  readonly locale: Locale;
  readonly provider: ProviderSettings | null;
}

export function ProviderLine({ locale, provider }: ProviderLineProps) {
  if (provider === null) return null;
  return (
    <p className="hint" data-provider-name={provider.provider}>
      {providerLabel(provider.provider, locale)} · {provider.model}
    </p>
  );
}

const TOGGLES = {
  chat: {
    action: 'tutor-provider',
    next: 'provider',
    icon: 'settings',
    name: 'tutor.openProvider',
  },
  provider: { action: 'tutor-chat', next: 'chat', icon: 'chat', name: 'tutor.backToChat' },
} as const;

interface ViewToggleProps extends Pick<ChatProps, 'locale' | 'screen' | 'onAction'> {
  /** The panel has no room for the name beside the icon. */
  readonly showsName: boolean;
}

/** Leads from the conversation to the provider and back. */
export function ViewToggle({ locale, screen: { view }, onAction, showsName }: ViewToggleProps) {
  const { action, next, icon, name } = TOGGLES[view];
  const label = translate(locale, name);
  return (
    <button
      type="button"
      className={showsName ? 'quiet-button chat-toggle' : 'quiet-button chat-icon'}
      data-action={action}
      aria-label={label}
      title={showsName ? undefined : label}
      onClick={() => onAction({ type: 'show', view: next })}
    >
      <Icon name={icon} />
      {showsName && label}
    </button>
  );
}

interface SubjectSelectProps extends Pick<ChatProps, 'locale' | 'subject' | 'onSubject'> {
  readonly choices: readonly StudySubject[];
}

export function SubjectSelect({ locale, subject, choices, onSubject }: SubjectSelectProps) {
  if (choices.length === 0) return null;
  return (
    <div className="select chat-subject">
      <select
        className="text-field"
        data-action="chat-subject"
        aria-label={translate(locale, 'tutor.subject')}
        value={subject?.id}
        onChange={({ currentTarget: { value } }) => {
          const chosen = choices.find(({ id }) => id === value);
          if (chosen !== undefined) onSubject(chosen);
        }}
      >
        {choices.map(({ id, title }) => (
          <option key={id} value={id}>
            {title[locale]}
          </option>
        ))}
      </select>
    </div>
  );
}

interface ChatBodyProps {
  readonly chat: ChatProps;
  /** Scrolls away with the messages. */
  readonly children?: ReactNode;
}

export function ChatBody({ chat, children }: ChatBodyProps) {
  const { locale, subject, tutor, screen, controls, onAction, onAddMaterial } = chat;
  const { provider } = tutor;
  return (
    <div
      className="tutor"
      data-tutor-status={controls.status}
      data-tutor-view={screen.view}
      data-exchange={screen.exchange.step}
    >
      {children}
      {screen.view === 'provider' && (
        <ProviderView
          locale={locale}
          screen={screen}
          saved={provider}
          keyStatus={keyStatusOf(screen, formAccount(screen.form))}
          controls={controls}
          onAction={onAction}
        />
      )}
      {screen.view === 'chat' && subject === null && (
        <section className="tutor-chat">
          <h3 tabIndex={-1} data-view-title>
            {translate(locale, 'tutor.chat')}
          </h3>
          <p className="hint">{translate(locale, 'tutor.noSubject')}</p>
          <button type="button" className="primary" onClick={onAddMaterial}>
            {translate(locale, 'nav.addMaterial')}
          </button>
        </section>
      )}
      {screen.view === 'chat' && subject !== null && (
        <Conversation
          key={subject.id}
          locale={locale}
          subject={subject}
          thread={currentThread(tutor, subject.id)}
          provider={provider}
          screen={screen}
          controls={controls}
          onAction={onAction}
          onOpenProvider={() => onAction({ type: 'show', view: 'provider' })}
        />
      )}
    </div>
  );
}
