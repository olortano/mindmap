import {
  type OrganizerChange,
  type OrganizerEntry,
  withCompletion,
} from '../domain/organizer/entry';
import type { StudyTask } from '../domain/organizer/plan';
import { type Locale, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { Calendar } from './Calendar';
import type { OrganizerAction, OrganizerState } from './organizer-state';
import { viewOrganizer } from './organizer-view';
import { PaceCard } from './PaceCard';
import { QuickAdd } from './QuickAdd';
import { RiskList } from './RiskList';
import type { SavedData } from './session';
import { TodayPlan } from './TodayPlan';

interface OrganizerScreenProps {
  readonly locale: Locale;
  readonly saved: SavedData;
  readonly state: OrganizerState;
  readonly now: number;
  readonly reviewed: string | null;
  readonly onAction: (action: OrganizerAction) => void;
  readonly onAdd: () => void;
  readonly onChange: (change: OrganizerChange) => void;
  readonly onOpenTask: (task: StudyTask) => void;
}

export function OrganizerScreen(props: OrganizerScreenProps) {
  const { locale, saved, state, now, reviewed, onAction, onAdd, onChange, onOpenTask } = props;
  const { subjects } = saved;
  const view = viewOrganizer(saved, now);
  const shared = { locale, subjects, view };
  const save = (entry: OrganizerEntry) => onChange({ type: 'save-entry', entry });
  const { message } = state;
  return (
    <>
      <QuickAdd
        locale={locale}
        subjects={subjects}
        state={state}
        now={now}
        onAction={onAction}
        onAdd={onAdd}
      />
      {message?.type === 'not-saved' && (
        <div className="undo">
          <Alert>{translate(locale, 'organizer.notSaved')}</Alert>
          <button type="button" data-action="retry-change" onClick={() => onChange(message.change)}>
            {translate(locale, 'error.retry')}
          </button>
        </div>
      )}
      <div className="organizer">
        <div className="organizer-column">
          <TodayPlan
            {...shared}
            message={message}
            reviewed={reviewed}
            onCheck={(check, isDone) => onChange({ type: isDone ? 'check' : 'uncheck', check })}
            onOpen={onOpenTask}
          />
          <RiskList
            {...shared}
            message={message}
            removed={state.removed}
            onComplete={(entry, isCompleted) =>
              save(withCompletion(entry, isCompleted, Date.now()))
            }
            onRemove={(entry) => onChange({ type: 'remove-entry', entry })}
            onRestore={save}
          />
        </div>
        <div className="organizer-column">
          <Calendar {...shared} state={state} onAction={onAction} />
          <PaceCard locale={locale} view={view} />
        </div>
      </div>
    </>
  );
}
