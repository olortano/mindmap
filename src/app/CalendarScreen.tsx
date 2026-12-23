import { type KeyboardEvent, useLayoutEffect, useRef } from 'react';
import { Calendar } from './Calendar';
import { ChangeFailed } from './ChangeFailed';
import { focusAfter } from './calendar-focus';
import { ImportPreview } from './ImportPreview';
import type { CalendarScreenProps } from './use-calendar-panel';
import { useClickGuard } from './use-click-guard';

export function CalendarScreen(props: CalendarScreenProps) {
  const { locale, state, onChange, onEscape } = props;
  const { panel, message } = state;

  const root = useRef<HTMLDivElement>(null);
  const shown = useRef(state);
  useLayoutEffect(() => {
    const move = focusAfter(shown.current, state);
    const isSameStep = shown.current.panel?.step.name === state.panel?.step.name;
    shown.current = state;
    const find = (selector: string) => root.current?.querySelector<HTMLElement>(selector);
    if (move !== null && (move.isAsked || document.activeElement === document.body)) {
      const target = move.selectors.map(find).find((element) => element != null);
      target?.focus({ preventScroll: state.panel?.type === 'entry' });
    }
    // In a narrow window the form is below the days, and a warning makes it longer.
    if (move !== null || !isSameStep)
      find('[data-panel="entry"]')?.scrollIntoView({ block: 'nearest' });
  }, [state]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || panel === null) return;
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    // The app leaves Escape alone in a field, but here it closes what is open from anywhere.
    event.preventDefault();
    onEscape();
  }

  const onClickCapture = useClickGuard();

  return (
    <div ref={root} className="calendar-screen" {...{ onKeyDown, onClickCapture }}>
      <ChangeFailed locale={locale} message={message} onRetry={onChange} />
      {panel?.type === 'import' ? (
        <ImportPreview {...props} panel={panel} />
      ) : (
        <Calendar {...props} form={panel} />
      )}
    </div>
  );
}
