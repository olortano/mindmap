import type { StudyTask } from '../domain/organizer/plan';
import { translate } from '../i18n/translate';
import { ChangeFailed, type OrganizerScreenProps } from './ChangeFailed';
import { QuickAdd } from './QuickAdd';
import { TodayPlan } from './TodayPlan';
import { UrgentList } from './UrgentList';

interface TodayScreenProps extends OrganizerScreenProps {
  readonly now: number;
  readonly reviewed: string | null;
  readonly onAdd: () => void;
  readonly onOpenTask: (task: StudyTask) => void;
  readonly onImport: () => void;
}

export function TodayScreen(props: TodayScreenProps) {
  const { locale, subjects, state, view, now, reviewed } = props;
  const { onAction, onAdd, onChange, onOpenTask, onImport } = props;
  const shared = { locale, subjects, view };
  return (
    <>
      <ChangeFailed locale={locale} message={state.message} onRetry={onChange} />
      <TodayPlan
        {...shared}
        message={state.message}
        reviewed={reviewed}
        onCheck={(check, isDone) => onChange({ type: isDone ? 'check' : 'uncheck', check })}
        onOpen={onOpenTask}
      />
      <UrgentList {...shared} />
      <QuickAdd
        locale={locale}
        subjects={subjects}
        state={state}
        now={now}
        onAction={onAction}
        onAdd={onAdd}
      />
      <ImportPrompt locale={locale} onImport={onImport} />
    </>
  );
}

function ImportPrompt({ locale, onImport }: Pick<TodayScreenProps, 'locale' | 'onImport'>) {
  return (
    <button
      type="button"
      className="drop-zone import-prompt"
      data-action="import-material"
      onClick={onImport}
    >
      {translate(locale, 'today.import')}
      <span className="drop-zone-text">{translate(locale, 'today.importText')}</span>
    </button>
  );
}
