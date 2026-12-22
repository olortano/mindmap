import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { type Locale, translate } from '../i18n/translate';
import {
  ChatBody,
  type ChatProps,
  ProviderLine,
  SubjectSelect,
  useChatRoot,
  ViewToggle,
} from './Chat';
import { CHAT_LIMITS, type ChatSize, clampChat, maxChatHeight } from './chat-size';

interface ChatPanelProps {
  readonly chat: ChatProps;
  /** The subjects to choose from. Null on a screen that shows one, because the chat is about it. */
  readonly choices: readonly StudySubject[] | null;
  readonly size: ChatSize;
  readonly onResize: (size: ChatSize) => void;
  readonly onExpand: () => void;
}

/** Not modal: the screen under it stays usable. */
export function ChatPanel({ chat, choices, size, onResize, onExpand }: ChatPanelProps) {
  const { locale, subject, screen, onAction, onSubject, onClose } = chat;
  const root = useChatRoot(chat);
  const expand = translate(locale, 'tutor.expand');
  return (
    <div
      {...root}
      className="chat-panel"
      role="dialog"
      aria-labelledby="chat-panel-title"
      data-chat-panel
      style={size}
    >
      <ResizeHandles locale={locale} size={size} onResize={onResize} />
      <div className="chat-header">
        <div className="chat-title">
          <h2 id="chat-panel-title">{translate(locale, 'tutor.heading')}</h2>
          {choices === null && subject !== null && <p>{subject.title[locale]}</p>}
          <ProviderLine locale={locale} provider={chat.tutor.provider} />
        </div>
        <ViewToggle locale={locale} screen={screen} onAction={onAction} showsName={false} />
        <button
          type="button"
          className="quiet-button chat-icon"
          data-action="expand-chat"
          aria-label={expand}
          title={expand}
          onClick={onExpand}
        >
          <span aria-hidden="true">⤢</span>
        </button>
        <button
          type="button"
          className="chat-icon"
          data-action="close-chat"
          aria-label={translate(locale, 'tutor.close')}
          aria-keyshortcuts="Escape"
          onClick={onClose}
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>
      <ChatBody chat={chat}>
        {screen.view === 'chat' && choices !== null && (
          <SubjectSelect
            locale={locale}
            subject={subject}
            choices={choices}
            onSubject={onSubject}
          />
        )}
      </ChatBody>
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
