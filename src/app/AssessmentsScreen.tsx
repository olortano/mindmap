import { type OrganizerEntry, withCompletion } from '../domain/organizer/entry';
import { ChangeFailed, type OrganizerScreenProps } from './ChangeFailed';
import { PaceCard } from './PaceCard';
import { QuickAdd } from './QuickAdd';
import { RiskList } from './RiskList';

interface AssessmentsScreenProps extends OrganizerScreenProps {
  readonly now: number;
  readonly onAdd: () => void;
}

export function AssessmentsScreen(props: AssessmentsScreenProps) {
  const { locale, subjects, state, view, now, onAction, onAdd, onChange } = props;
  const save = (entry: OrganizerEntry) => onChange({ type: 'save-entry', entry });
  return (
    <>
      <ChangeFailed locale={locale} message={state.message} onRetry={onChange} />
      <PaceCard locale={locale} view={view} />
      <RiskList
        locale={locale}
        subjects={subjects}
        view={view}
        message={state.message}
        removed={state.removed}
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
    </>
  );
}
