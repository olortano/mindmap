import { type FormEvent, type ReactNode, useEffect, useRef } from 'react';
import type { CivilDate } from '../domain/calendar/civil-date';
import type { Subject } from '../domain/knowledge/subject';
import type { EntryDraft } from '../domain/organizer/entry';
import { parseQuickAdd, type QuickAddProblem } from '../domain/organizer/quick-add';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import type { OrganizerAction, OrganizerState } from './organizer-state';
import { entryTitle, entryWhen, readingText } from './organizer-text';
import { momentOf } from './when';

const MAX_LENGTH = 120;

const PROBLEMS = {
  'no-name': 'quickAdd.noName',
  'no-date': 'quickAdd.noDate',
  'bad-date': 'quickAdd.badDate',
  'several-dates': 'quickAdd.severalDates',
  'weekday-mismatch': 'quickAdd.weekdayMismatch',
  past: 'quickAdd.past',
  'bad-time': 'quickAdd.badTime',
  'bad-weight': 'quickAdd.badWeight',
} satisfies Record<QuickAddProblem, MessageKey>;

interface QuickAddProps {
  readonly locale: Locale;
  readonly subjects: readonly Subject[];
  readonly state: OrganizerState;
  readonly now: number;
  readonly onAction: (action: OrganizerAction) => void;
  readonly onAdd: () => void;
}

export function QuickAdd({ locale, subjects, state, now, onAction, onAdd }: QuickAddProps) {
  const { text, input, message } = state;
  const moment = momentOf(now);
  const read = (typed: string) => parseQuickAdd(typed, subjects, moment);
  const reading = read(text);
  const problem = input.name === 'rejected' && !reading.ok ? reading.problem : null;
  const added = message?.type === 'added' ? message.entry : null;

  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (added !== null) field.current?.focus();
  }, [added]);

  function submit(event: FormEvent) {
    event.preventDefault();
    onAdd();
  }

  return (
    <form className="quick-add" data-quick-add={input.name} onSubmit={submit}>
      <div className="quick-add-controls">
        <label className="quick-add-field">
          <input
            ref={field}
            type="text"
            data-action="quick-add"
            aria-label={translate(locale, 'quickAdd.label')}
            aria-invalid={problem !== null}
            aria-describedby="quick-add-line"
            placeholder={translate(locale, 'quickAdd.placeholder')}
            maxLength={MAX_LENGTH}
            autoComplete="off"
            spellCheck={false}
            readOnly={input.name === 'saving'}
            value={text}
            onChange={({ currentTarget: { value } }) =>
              onAction({ type: 'type', text: value, isUnderstood: read(value).ok })
            }
          />
          {reading.ok && <Preview locale={locale} draft={reading.draft} today={moment.date} />}
        </label>
        <button type="submit" className="primary" data-action="add-entry">
          <span className="visually-hidden">{translate(locale, 'quickAdd.add')}</span>
          <span aria-hidden="true">Enter ↵</span>
        </button>
      </div>
      {input.name === 'failed' && <Alert>{translate(locale, 'quickAdd.saveFailed')}</Alert>}
      <div id="quick-add-line">{renderLine()}</div>
    </form>
  );

  function renderLine(): ReactNode {
    if (reading.ok) {
      return (
        <p className="quick-add-reading" data-reading>
          {readingText(reading.draft, subjects, moment.date, locale)}
        </p>
      );
    }
    if (problem !== null) {
      return (
        <div data-problem={problem}>
          <Alert>
            {translate(locale, PROBLEMS[problem])} {translate(locale, 'quickAdd.examples')}
          </Alert>
        </div>
      );
    }
    if (added !== null) {
      const name = entryTitle(added, subjects, locale);
      return <p className="quick-add-reading">{translate(locale, 'organizer.added', { name })}</p>;
    }
    return <p className="hint">{translate(locale, 'quickAdd.hint')}</p>;
  }
}

interface PreviewProps {
  readonly locale: Locale;
  readonly draft: EntryDraft;
  readonly today: CivilDate;
}

function Preview({ locale, draft, today }: PreviewProps) {
  const { date, time } = draft;
  return (
    <span className="badge" data-preview={time === null ? date : `${date}T${time}`}>
      {entryWhen(draft, today, locale)}
    </span>
  );
}
