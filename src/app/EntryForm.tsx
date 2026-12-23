import type { FormEvent, MouseEvent } from 'react';
import { parseCivilDate } from '../domain/calendar/civil-date';
import { ENTRY_KINDS, type EntryKind } from '../domain/organizer/entry';
import { type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { duplicateOfEntry, type EntryPanel, type EntryProblem } from './calendar-panel';
import { DuplicateWarning } from './DuplicateWarning';
import { SubjectOptions } from './SubjectOptions';
import type { CalendarScreenProps } from './use-calendar-panel';

const MAX_TITLE_LENGTH = 120;

const PROBLEMS = {
  'no-date': 'quickAdd.noDate',
  'no-name': 'quickAdd.noName',
} satisfies Record<EntryProblem, MessageKey>;

interface EntryFormProps
  extends Pick<CalendarScreenProps, 'locale' | 'subjects' | 'entries' | 'view' | 'controls'> {
  readonly panel: EntryPanel;
}

export function EntryForm({ locale, subjects, entries, view, controls, panel }: EntryFormProps) {
  const { fields, step } = panel;
  const { onPanel, submitEntry } = controls;
  const t = (key: MessageKey) => translate(locale, key);
  const edit = (changed: Partial<EntryPanel['fields']>) =>
    onPanel({ type: 'edit-entry', fields: changed });

  const isSaving = step.name === 'saving';
  const problem = step.name === 'rejected' ? step.problem : null;
  const duplicate = step.name === 'confirming' ? duplicateOfEntry(fields, entries) : null;
  const date = parseCivilDate(fields.date);
  const isPast = date !== null && date < view.today;

  function submit(event: FormEvent) {
    event.preventDefault();
    submitEntry();
  }

  /** The second click of a double click would answer a warning that nobody has read yet. */
  function ignoreDoubleClick(event: MouseEvent) {
    if (event.detail > 1) event.preventDefault();
  }

  return (
    <form
      className="entry-form"
      aria-labelledby="entry-form-title"
      noValidate
      data-panel="entry"
      data-step={step.name}
      onSubmit={submit}
    >
      <h3 id="entry-form-title">{t('entryForm.title')}</h3>
      <div className="field">
        <label htmlFor="entry-title">{t('entryForm.name')}</label>
        <input
          id="entry-title"
          type="text"
          className="text-field"
          data-action="entry-title"
          aria-invalid={problem === 'no-name'}
          maxLength={MAX_TITLE_LENGTH}
          autoComplete="off"
          value={fields.title}
          onChange={({ currentTarget }) => edit({ title: currentTarget.value })}
        />
      </div>
      <div className="field">
        <label htmlFor="entry-subject">{t('entryForm.subject')}</label>
        <div className="select">
          <select
            id="entry-subject"
            className="text-field"
            data-action="entry-subject"
            value={fields.subjectId ?? ''}
            onChange={({ currentTarget }) => edit({ subjectId: currentTarget.value || null })}
          >
            <SubjectOptions locale={locale} subjects={subjects} />
          </select>
        </div>
      </div>
      <div className="entry-form-pair">
        <div className="field">
          <label htmlFor="entry-date">{t('entryForm.date')}</label>
          <input
            id="entry-date"
            type="date"
            className="text-field"
            data-action="entry-date"
            aria-invalid={problem === 'no-date'}
            aria-describedby={isPast ? 'entry-passed' : undefined}
            max="9999-12-31"
            value={fields.date}
            onChange={({ currentTarget }) => edit({ date: currentTarget.value })}
          />
        </div>
        <div className="field">
          <label htmlFor="entry-kind">{t('entryForm.kind')}</label>
          <div className="select">
            <select
              id="entry-kind"
              className="text-field"
              data-action="entry-kind"
              value={fields.kind}
              onChange={({ currentTarget }) => edit({ kind: currentTarget.value as EntryKind })}
            >
              {ENTRY_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {t(`entry.${kind}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
      {isPast && (
        <p id="entry-passed" className="hint" data-passed>
          {t('organizer.passed')}
        </p>
      )}
      {problem !== null && (
        <div data-problem={problem}>
          <Alert>{t(PROBLEMS[problem])}</Alert>
        </div>
      )}
      {step.name === 'failed' && <Alert>{t('quickAdd.saveFailed')}</Alert>}
      {duplicate !== null && (
        <div role="alert" className="entry-form-warning">
          <DuplicateWarning locale={locale} subjects={subjects} duplicate={duplicate} rows={[]} />
        </div>
      )}
      <div className="entry-form-buttons">
        <button
          type="submit"
          className="primary"
          data-action="save-assessment"
          aria-disabled={isSaving}
          onClick={ignoreDoubleClick}
        >
          {t(step.name === 'confirming' ? 'entryForm.addAnyway' : 'entryForm.add')}
        </button>
        <button
          type="button"
          data-action="cancel-assessment"
          aria-disabled={isSaving}
          onClick={() => onPanel({ type: 'close' })}
        >
          {t('entryForm.cancel')}
        </button>
      </div>
    </form>
  );
}
