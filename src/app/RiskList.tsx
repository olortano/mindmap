import { type ReactNode, useEffect, useRef } from 'react';
import type { CivilDate } from '../domain/calendar/civil-date';
import type { Subject } from '../domain/knowledge/subject';
import type { OrganizerEntry } from '../domain/organizer/entry';
import type { Assessment } from '../domain/organizer/plan';
import { type Locale, translate } from '../i18n/translate';
import { CheckBox } from './CheckBox';
import { Glyph } from './Glyph';
import type { OrganizerMessage } from './organizer-state';
import { entryMeta, entryTitle, ownName, riskGlyph, statusText } from './organizer-text';
import { type AssessmentColumn, assessmentRows, type OrganizerView } from './organizer-view';
import { RiskBar } from './RiskBar';

const COLUMNS: readonly AssessmentColumn[] = ['exams', 'projects'];

interface RiskListProps {
  readonly locale: Locale;
  readonly subjects: readonly Subject[];
  readonly view: OrganizerView;
  readonly message: OrganizerMessage | null;
  readonly removed: OrganizerEntry | null;
  readonly onComplete: (entry: OrganizerEntry, isCompleted: boolean) => void;
  readonly onRemove: (entry: OrganizerEntry) => void;
  readonly onRestore: (entry: OrganizerEntry) => void;
}

export function RiskList(props: RiskListProps) {
  const { locale, subjects, view, message, removed, onComplete, onRemove, onRestore } = props;
  const { assessments, today } = view;
  const open = assessments.filter(({ entry }) => !entry.isCompleted);
  const completed = assessments.filter(({ entry }) => entry.isCompleted);

  // A row that was removed, completed or brought back took the focused control with it.
  const heading = useRef<HTMLHeadingElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const shown = useRef(message);
  useEffect(() => {
    if (message === shown.current) return;
    shown.current = message;
    if (message?.type === 'removed') undo.current?.focus();
    else if (message !== null && document.activeElement === document.body) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [message]);

  const renderEntry = (assessment: Assessment) => (
    <EntryRow
      key={assessment.entry.id}
      locale={locale}
      name={entryTitle(assessment.entry, subjects, locale)}
      assessment={assessment}
      today={today}
      onComplete={onComplete}
      onRemove={onRemove}
    />
  );

  return (
    <section className="organizer-card">
      <div>
        <h2 ref={heading} tabIndex={-1}>
          {translate(locale, 'entries.title')}
        </h2>
        {open.length > 0 && <p className="hint">{translate(locale, 'entries.hint')}</p>}
      </div>
      {removed !== null && (
        <div className="undo">
          <p>
            {translate(locale, 'organizer.removed', {
              name: entryTitle(removed, subjects, locale),
            })}
          </p>
          <button
            ref={undo}
            type="button"
            data-action="undo-remove"
            onClick={() => onRestore(removed)}
          >
            {translate(locale, 'entries.undo')}
          </button>
        </div>
      )}
      {open.length > 0 ? (
        <SubjectTable
          locale={locale}
          label={translate(locale, 'entries.title')}
          assessments={open}
          renderEntry={renderEntry}
        />
      ) : (
        <p>{translate(locale, 'entries.empty')}</p>
      )}
      {completed.length > 0 && (
        <details className="completed" data-completed>
          <summary>{translate(locale, 'entries.completed', { count: completed.length })}</summary>
          <SubjectTable
            locale={locale}
            label={translate(locale, 'entries.completed', { count: completed.length })}
            assessments={completed}
            renderEntry={renderEntry}
          />
        </details>
      )}
    </section>
  );
}

interface SubjectTableProps {
  readonly locale: Locale;
  readonly label: string;
  readonly assessments: readonly Assessment[];
  readonly renderEntry: (assessment: Assessment) => ReactNode;
}

function SubjectTable({ locale, label, assessments, renderEntry }: SubjectTableProps) {
  return (
    <table className="subject-table" aria-label={label}>
      <thead>
        <tr>
          {COLUMNS.map((column) => (
            <th key={column} scope="col">
              {translate(locale, `entries.column.${column}`)}
            </th>
          ))}
        </tr>
      </thead>
      {assessmentRows(assessments).map((row) => (
        <tbody key={row.subject?.id ?? ''} data-subject-row={row.subject?.id ?? ''}>
          <tr>
            <th colSpan={COLUMNS.length} scope="rowgroup">
              {row.subject?.title[locale] ?? translate(locale, 'entryForm.noSubject')}
            </th>
          </tr>
          <tr>
            {COLUMNS.map((column) => (
              <td key={column} data-column={column}>
                {row[column].length > 0 && <ul className="rows">{row[column].map(renderEntry)}</ul>}
              </td>
            ))}
          </tr>
        </tbody>
      ))}
    </table>
  );
}

interface EntryRowProps extends Pick<RiskListProps, 'locale' | 'onComplete' | 'onRemove'> {
  /** With its subject, for what is read out away from the table. */
  readonly name: string;
  readonly assessment: Assessment;
  readonly today: CivilDate;
}

function EntryRow(props: EntryRowProps) {
  const { locale, name, assessment, today, onComplete, onRemove } = props;
  const { entry, subject, risk } = assessment;
  return (
    <li
      className="row entry"
      data-entry-id={entry.id}
      data-done={entry.isCompleted}
      data-risk={risk?.tier ?? 'none'}
      data-segments={risk?.segments}
    >
      <CheckBox
        action="complete-entry"
        label={translate(locale, 'organizer.done', { name })}
        isChecked={entry.isCompleted}
        onToggle={() => onComplete(entry, !entry.isCompleted)}
      />
      <div className="entry-name">
        <p className="row-title">{subject === null ? name : ownName(entry, locale)}</p>
        <p className="row-meta">{entryMeta(assessment, today, locale)}</p>
        {!entry.isCompleted && (
          <p className="entry-status" data-risk-label>
            {risk !== null && <Glyph>{riskGlyph(risk)}</Glyph>} {statusText(assessment, locale)}
          </p>
        )}
      </div>
      <button
        type="button"
        className="icon-button"
        data-action="remove-entry"
        aria-label={translate(locale, 'entries.remove', { name })}
        onClick={() => onRemove(entry)}
      >
        <span aria-hidden="true">✕</span>
      </button>
      {risk !== null && <RiskBar locale={locale} risk={risk} />}
    </li>
  );
}
