import type { Subject } from '../domain/knowledge/subject';
import type { OrganizerChange } from '../domain/organizer/entry';
import { type Locale, translate } from '../i18n/translate';
import { Alert } from './Alert';
import type { OrganizerAction, OrganizerMessage, OrganizerState } from './organizer-state';
import type { OrganizerView } from './organizer-view';

/** What today, the calendar and the assessments share. */
export interface OrganizerScreenProps {
  readonly locale: Locale;
  readonly subjects: readonly Subject[];
  readonly state: OrganizerState;
  readonly view: OrganizerView;
  readonly onAction: (action: OrganizerAction) => void;
  readonly onChange: (change: OrganizerChange) => void;
}

interface ChangeFailedProps {
  readonly locale: Locale;
  readonly message: OrganizerMessage | null;
  readonly onRetry: (change: OrganizerChange) => void;
}

export function ChangeFailed({ locale, message, onRetry }: ChangeFailedProps) {
  if (message?.type !== 'not-saved') return null;
  return (
    <div className="undo">
      <Alert>{translate(locale, 'organizer.notSaved')}</Alert>
      <button type="button" data-action="retry-change" onClick={() => onRetry(message.change)}>
        {translate(locale, 'error.retry')}
      </button>
    </div>
  );
}
