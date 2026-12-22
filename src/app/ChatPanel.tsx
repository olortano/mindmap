import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { StudySubject } from '../domain/kb-intake/study-set';
import type { TutorData } from '../domain/tutor/thread';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Conversation } from './Conversation';
import { CHAT_LIMITS, type ChatSize, clampChat, maxChatHeight } from './chat-size';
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

interface ChatPanelProps {
  readonly locale: Locale;
  /** Null when the app has no subject at all. */
  readonly subject: StudySubject | null;
  /** The subjects to choose from. Null on a screen that shows one, because the chat is about it. */
  readonly choices: readonly StudySubject[] | null;
  readonly tutor: TutorData;
  readonly screen: TutorScreen;
  readonly controls: TutorControls;
  readonly size: ChatSize;
  readonly onAction: (action: TutorAction) => void;
  readonly onSubject: (subject: StudySubject) => void;
  readonly onResize: (size: ChatSize) => void;
  readonly onAddMaterial: () => void;
  readonly onClose: () => void;
  readonly onEscape: () => void;
}

/** Not modal: the screen under it stays usable. */
export function ChatPanel(props: ChatPanelProps) {
  const { locale, subject, choices, tutor, screen, controls, size } = props;
  const { onAction, onSubject, onResize, onAddMaterial, onClose, onEscape } = props;
  const { status } = controls;
  const { view, exchange } = screen;
  const t = (key: MessageKey) => translate(locale, key);

  const panel = useRef<HTMLDivElement>(null);
  const shownView = useRef<TutorView | null>(null);
  useLayoutEffect(() => {
    // Also when the composer goes away, because a key turned out to be missing.
    const isLost = document.activeElement === document.body;
    if (shownView.current === view && (status === 'ready' || !isLost)) return;
    const isOpening = shownView.current === null;
    shownView.current = view;
    const question = isOpening ? panel.current?.querySelector<HTMLElement>('textarea') : null;
    (question ?? panel.current?.querySelector<HTMLElement>('[data-view-title]'))?.focus();
  }, [view, status]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (event.key === 'Escape') {
      // The app leaves Escape alone in a text field, but here it closes the panel from anywhere.
      event.preventDefault();
      onEscape();
    } else if (!event.metaKey && !event.ctrlKey) {
      // The keys that rate, cover or move belong to the screen under the panel.
      event.stopPropagation();
    }
  }

  const show = (next: TutorView) => () => onAction({ type: 'show', view: next });
  const { provider } = tutor;

  return (
    <div
      ref={panel}
      // WebKit does not focus a clicked button, so the panel takes the focus and the keys that follow.
      tabIndex={-1}
      className="chat-panel"
      role="dialog"
      aria-labelledby="chat-panel-title"
      data-chat-panel
      style={size}
      onKeyDown={onKeyDown}
    >
      <ResizeHandles locale={locale} size={size} onResize={onResize} />
      <div className="chat-header">
        <div className="chat-title">
          <h2 id="chat-panel-title">{t('tutor.heading')}</h2>
          {choices === null && subject !== null && <p>{subject.title[locale]}</p>}
          {provider !== null && (
            <p className="hint" data-provider-name={provider.provider}>
              {providerLabel(provider.provider, locale)} · {provider.model}
            </p>
          )}
        </div>
        {view === 'chat' ? (
          <button
            type="button"
            className="quiet-button chat-icon"
            data-action="tutor-provider"
            aria-label={t('tutor.openProvider')}
            title={t('tutor.openProvider')}
            onClick={show('provider')}
          >
            <Icon name="settings" />
          </button>
        ) : (
          <button
            type="button"
            className="quiet-button"
            data-action="tutor-chat"
            onClick={show('chat')}
          >
            {t('tutor.backToChat')}
          </button>
        )}
        <button
          type="button"
          className="chat-icon"
          data-action="close-chat"
          aria-label={t('tutor.close')}
          aria-keyshortcuts="Escape"
          onClick={onClose}
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>
      <div
        className="tutor"
        data-tutor-status={status}
        data-tutor-view={view}
        data-exchange={exchange.step}
      >
        {choices !== null && choices.length > 0 && view === 'chat' && (
          <div className="select chat-subject">
            <select
              className="text-field"
              data-action="chat-subject"
              aria-label={t('tutor.subject')}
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
        )}
        {view === 'provider' && (
          <ProviderView
            locale={locale}
            screen={screen}
            saved={provider}
            keyStatus={keyStatusOf(screen, formAccount(screen.form))}
            controls={controls}
            onAction={onAction}
          />
        )}
        {view === 'chat' && subject === null && (
          <section className="tutor-chat">
            <h3 tabIndex={-1} data-view-title>
              {t('tutor.chat')}
            </h3>
            <p className="hint">{t('tutor.noSubject')}</p>
            <button type="button" className="primary" onClick={onAddMaterial}>
              {t('nav.addMaterial')}
            </button>
          </section>
        )}
        {view === 'chat' && subject !== null && (
          <Conversation
            key={subject.id}
            locale={locale}
            subject={subject}
            thread={currentThread(tutor, subject.id)}
            provider={provider}
            screen={screen}
            controls={controls}
            onAction={onAction}
            onOpenProvider={show('provider')}
          />
        )}
      </div>
    </div>
  );
}

const KEY_STEP = 20;

interface ResizeHandlesProps {
  readonly locale: Locale;
  readonly size: ChatSize;
  readonly onResize: (size: ChatSize) => void;
}

/**
 * The panel is held at its bottom right corner, so it grows to the left and to the top. The sides are
 * window splitters of WAI-ARIA: separators that take the focus and the arrow keys.
 */
function ResizeHandles({ locale, size, onResize }: ResizeHandlesProps) {
  const from = useRef<{ x: number; y: number; size: ChatSize } | null>(null);
  const windowHeight = useWindowHeight();
  // The stylesheet can show the panel smaller than the size that was asked for.
  const shown = clampChat(size, windowHeight);

  const drag = (sides: { readonly width: 0 | 1; readonly height: 0 | 1 }) => ({
    onPointerDown: (event: PointerEvent) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      from.current = { x: event.clientX, y: event.clientY, size: shown };
    },
    onPointerMove: ({ clientX, clientY }: PointerEvent) => {
      if (from.current === null) return;
      const { x, y, size: start } = from.current;
      const width = start.width + sides.width * (x - clientX);
      const height = start.height + sides.height * (y - clientY);
      onResize(clampChat({ width, height }, windowHeight));
    },
    onPointerUp: stop,
    onPointerCancel: stop,
  });

  function stop() {
    from.current = null;
  }

  const onArrow =
    (grow: string, shrink: string, side: keyof ChatSize) => (event: KeyboardEvent) => {
      if (event.key !== grow && event.key !== shrink) return;
      event.preventDefault();
      const step = event.key === grow ? KEY_STEP : -KEY_STEP;
      onResize(clampChat({ ...shown, [side]: shown[side] + step }, windowHeight));
    };

  return (
    <>
      <hr
        tabIndex={0}
        {...drag({ width: 1, height: 0 })}
        className="chat-resize"
        data-resize="left"
        aria-orientation="vertical"
        aria-label={translate(locale, 'tutor.resize.width')}
        aria-valuemin={CHAT_LIMITS.width.min}
        aria-valuemax={CHAT_LIMITS.width.max}
        aria-valuenow={Math.round(shown.width)}
        onKeyDown={onArrow('ArrowLeft', 'ArrowRight', 'width')}
      />
      <hr
        tabIndex={0}
        {...drag({ width: 0, height: 1 })}
        className="chat-resize"
        data-resize="top"
        aria-orientation="horizontal"
        aria-label={translate(locale, 'tutor.resize.height')}
        aria-valuemin={CHAT_LIMITS.height.min}
        aria-valuemax={maxChatHeight(windowHeight)}
        aria-valuenow={Math.round(shown.height)}
        onKeyDown={onArrow('ArrowUp', 'ArrowDown', 'height')}
      />
      <div
        {...drag({ width: 1, height: 1 })}
        className="chat-resize"
        data-resize="corner"
        aria-hidden="true"
      />
    </>
  );
}

function useWindowHeight(): number {
  const read = () => document.documentElement.clientHeight;
  const [height, setHeight] = useState(read);
  useEffect(() => {
    const observer = new ResizeObserver(() => setHeight(read()));
    observer.observe(document.documentElement);
    return () => observer.disconnect();
  }, []);
  return height;
}
