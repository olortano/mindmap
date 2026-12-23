import type { FormEvent, MouseEvent } from 'react';
import { type CivilDate, parseCivilDate } from '../domain/calendar/civil-date';
import type { Subject } from '../domain/knowledge/subject';
import {
  DEFAULT_WEIGHTS,
  ENTRY_KINDS,
  type EntryKind,
  type OrganizerEntry,
} from '../domain/organizer/entry';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import {
  duplicateOfEntry,
  type EntryAction,
  type EntryPanel,
  type EntryProblem,
  editedEntry,
} from './calendar-panel';
import { DuplicateWarning } from './DuplicateWarning';
import { SubjectOptions } from './SubjectOptions';

const MAX_TITLE_LENGTH = 120;

const ADDING = {
  title: 'entryForm.title',
  submit: 'entryForm.add',
  submitAnyway: 'entryForm.addAnyway',
  failed: 'quickAdd.saveFailed',
} satisfies Record<string, MessageKey>;

const EDITING = {
  title: 'entryForm.editTitle',
  submit: 'entryForm.save',
  submitAnyway: 'entryForm.saveAnyway',
  failed: 'entryForm.saveFailed',
} satisfies Record<string, MessageKey>;

const PROBLEMS = {
  'no-date': 'quickAdd.noDate',
  'no-name': 'quickAdd.noName',
  'bad-time': 'quickAdd.badTime',
  'bad-weight': 'quickAdd.badWeight',
} satisfies Record<EntryProblem, MessageKey>;

interface EntryFormProps {
  readonly locale: Locale;
  readonly subjects: readonly Subject[];
  readonly entries: readonly OrganizerEntry[];
  readonly today: CivilDate;
  readonly panel: EntryPanel;
  /** The calendar asks for less: neither the hour nor the share of the grade. */
  readonly hasDetails: boolean;
  readonly onAction: (action: EntryAction) => void;
  readonly onSubmit: () => void;
}

export function EntryForm(props: EntryFormProps) {
  const { locale, subjects, entries, today, panel, hasDetails, onAction, onSubmit } = props;
  const { fields, step } = panel;
  const t = (key: MessageKey) => translate(locale, key);
  const edit = (changed: Partial<EntryPanel['fields']>) =>
    onAction({ type: 'edit-entry', fields: changed });
  const texts = editedEntry(panel, entries) === null ? ADDING : EDITING;

  const isSaving = step.name === 'saving';
  const problem = step.name === 'rejected' ? step.problem : null;
  const duplicate = step.name === 'confirming' ? duplicateOfEntry(panel, entries) : null;
  const date = parseCivilDate(fields.date);
  const isPast = date !== null && date < today;

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit();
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
      <h3 id="entry-form-title">{t(texts.title)}</h3>
      <div className="field">
        <label htmlFor="entry-title">
          {t(hasDetails ? 'entryForm.nameOrNote' : 'entryForm.name')}
        </label>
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
            value={subjects.find(({ id }) => id === fields.subjectId)?.id ?? ''}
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
      {hasDetails && (
        <div className="entry-form-pair">
          <div className="field">
            <label htmlFor="entry-time">{t('entryForm.time')}</label>
            {/* A native time field reads as empty while it is incomplete, and the hour would be lost. */}
            <input
              id="entry-time"
              type="text"
              className="text-field"
              data-action="entry-time"
              aria-invalid={problem === 'bad-time'}
              placeholder={t('entryForm.timeExample')}
              autoComplete="off"
              value={fields.time}
              onChange={({ currentTarget }) => edit({ time: currentTarget.value })}
            />
          </div>
          <div className="field">
            <label htmlFor="entry-weight">{t('entryForm.weight')}</label>
            <input
              id="entry-weight"
              type="text"
              inputMode="numeric"
              className="text-field"
              data-action="entry-weight"
              aria-invalid={problem === 'bad-weight'}
              autoComplete="off"
              value={fields.weight ?? DEFAULT_WEIGHTS[fields.kind]}
              onChange={({ currentTarget }) => edit({ weight: currentTarget.value })}
            />
          </div>
        </div>
      )}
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
      {step.name === 'failed' && <Alert>{t(texts.failed)}</Alert>}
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
          {t(step.name === 'confirming' ? texts.submitAnyway : texts.submit)}
        </button>
        <button
          type="button"
          data-action="cancel-assessment"
          aria-disabled={isSaving}
          onClick={() => onAction({ type: 'close' })}
        >
          {t('entryForm.cancel')}
        </button>
      </div>
    </form>
  );
}
