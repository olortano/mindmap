import { type KeyboardEvent, useLayoutEffect, useRef } from 'react';
import { type OrganizerEntry, withCompletion } from '../domain/organizer/entry';
import { focusAfter } from './assessments-focus';
import { ChangeFailed, type OrganizerScreenProps } from './ChangeFailed';
import { PaceCard } from './PaceCard';
import { QuickAdd } from './QuickAdd';
import { RiskList } from './RiskList';
import { useClickGuard } from './use-click-guard';
import type { FormControls } from './use-entry-form';

interface AssessmentsScreenProps extends OrganizerScreenProps {
  readonly now: number;
  readonly controls: FormControls;
  readonly onAdd: () => void;
  readonly onEscape: () => void;
}

export function AssessmentsScreen(props: AssessmentsScreenProps) {
  const { locale, subjects, state, view, now, controls } = props;
  const { onAction, onAdd, onChange, onEscape } = props;
  const save = (entry: OrganizerEntry) => onChange({ type: 'save-entry', entry });

  const root = useRef<HTMLDivElement>(null);
  const shown = useRef(state);
  useLayoutEffect(() => {
    const move = focusAfter(shown.current, state);
    const isSameStep = shown.current.form?.step.name === state.form?.step.name;
    shown.current = state;
    const find = (selector: string) => root.current?.querySelector<HTMLElement>(selector);
    if (move !== null && (move.isAsked || document.activeElement === document.body)) {
      const target = move.selectors.map(find).find((element) => element != null);
      target?.focus({ preventScroll: state.form !== null });
    }
    // A warning makes the form longer.
    if (move !== null || !isSameStep)
      find('[data-panel="entry"]')?.scrollIntoView({ block: 'nearest' });
  }, [state]);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || state.form === null) return;
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    // The app leaves Escape alone in a field, but here it closes the form from anywhere.
    event.preventDefault();
    onEscape();
  }

  const onClickCapture = useClickGuard();

  return (
    <div ref={root} className="assessments-screen" {...{ onKeyDown, onClickCapture }}>
      <ChangeFailed locale={locale} message={state.message} onRetry={onChange} />
      <PaceCard locale={locale} view={view} />
      <RiskList
        locale={locale}
        subjects={subjects}
        view={view}
        message={state.message}
        removed={state.removed}
        form={state.form}
        controls={controls}
        onComplete={(entry, isCompleted) => save(withCompletion(entry, isCompleted, Date.now()))}
        onRemove={(entry) => onChange({ type: 'remove-entry', entry })}
        onRestore={save}
      />
      <QuickAdd
        locale={locale}
        subjects={subjects}
        state={state}
        now={now}
        onAction={onAction}
        onAdd={onAdd}
      />
    </div>
  );
}
