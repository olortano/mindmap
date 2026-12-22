import { useMemo } from 'react';
import { type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { CheckBox } from './CheckBox';
import { type CheckedRow, checkRows, type ImportPanel } from './calendar-panel';
import { DuplicateWarning } from './DuplicateWarning';
import { Glyph } from './Glyph';
import { rowMeta, rowName, rowWhen } from './organizer-text';
import { SubjectOptions } from './SubjectOptions';
import { TextRefused } from './TextRefused';
import { UnreadLines } from './UnreadLines';
import type { CalendarScreenProps } from './use-calendar-panel';
import { capitalized } from './when';

/** In a narrow window the rows are no table boxes any more, and WebKit then forgets their roles. */
const TABLE = { role: 'table' } as const;
const ROW_GROUP = { role: 'rowgroup' } as const;
const ROW = { role: 'row' } as const;
const COLUMN = { role: 'columnheader' } as const;
const CELL = { role: 'cell' } as const;

const COLUMNS = [
  'import.column.choose',
  'entryForm.date',
  'entryForm.subject',
  'entryForm.kind',
  'import.column.title',
  'import.column.status',
] as const satisfies readonly MessageKey[];

interface ImportPreviewProps extends CalendarScreenProps {
  readonly panel: ImportPanel;
}

export function ImportPreview(props: ImportPreviewProps) {
  const { locale, subjects, entries, state, view, controls, panel } = props;
  const { rows, unread, step } = panel;
  const { onPanel, importEntries } = controls;
  const { today } = view;
  const checked = useMemo(() => checkRows(rows, entries, today), [rows, entries, today]);
  const count = checked.filter(({ isChecked }) => isChecked).length;
  const isSaving = step.name === 'saving';
  const t = (key: MessageKey, values?: Record<string, string | number>) =>
    translate(locale, key, values);

  return (
    <section
      className="organizer-card import-card"
      aria-labelledby="import-title"
      data-panel="import"
      data-step={step.name}
    >
      <div className="import-heading">
        <h2 id="import-title" tabIndex={-1} data-import-title>
          {t('import.title')}
        </h2>
        <p className="import-file" data-import-file>
          {panel.fileName}
        </p>
        <p>{t('import.notSaved')}</p>
        <p className="hint">{t('import.summary', { read: rows.length, unread: unread.length })}</p>
      </div>
      <TextRefused locale={locale} refusal={state.refusal} />
      {rows.length === 0 ? (
        <div data-import-empty>
          <p>{t('import.empty')}</p>
          <p className="hint">{t('import.example')}</p>
        </div>
      ) : (
        <table {...TABLE} className="import-table" aria-labelledby="import-title">
          <thead {...ROW_GROUP}>
            <tr {...ROW}>
              {COLUMNS.map((column) => (
                <th key={column} {...COLUMN} scope="col">
                  {t(column)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody {...ROW_GROUP}>{checked.map(renderRow)}</tbody>
        </table>
      )}
      {step.name === 'failed' && <Alert>{t('import.failed', { added: step.added })}</Alert>}
      <div className="import-buttons">
        <button
          type="button"
          className="primary"
          data-action="import-entries"
          aria-disabled={count === 0 || isSaving}
          onClick={importEntries}
        >
          {isSaving ? t('import.saving') : t('import.add', { count })}
        </button>
        <button
          type="button"
          data-action="cancel-import"
          aria-disabled={isSaving}
          onClick={() => onPanel({ type: 'close' })}
        >
          {t('entryForm.cancel')}
        </button>
      </div>
      <UnreadLines locale={locale} panel={panel} controls={controls} />
    </section>
  );

  function renderRow({ row, duplicate, isPast, isChecked }: CheckedRow) {
    const { id, draft, number, source, text } = row;
    const name = rowName(row, subjects, locale);
    return (
      <tr key={id} {...ROW} data-import-row={number} data-checked={isChecked} data-source={source}>
        <td {...CELL} className="import-choice">
          <CheckBox
            action="choose-import-row"
            label={t('import.chooseRow', { name })}
            isChecked={isChecked}
            onToggle={() => onPanel({ type: 'choose-row', id, isChosen: !isChecked })}
          />
        </td>
        <td {...CELL} className="import-date">
          {rowWhen(draft, locale)}
        </td>
        <td {...CELL} className="import-subject">
          <div className="select">
            <select
              className="text-field"
              data-action="import-subject"
              aria-label={t('import.subjectOf', { name })}
              value={draft.subjectId ?? ''}
              onChange={({ currentTarget }) =>
                onPanel({ type: 'choose-subject', id, subjectId: currentTarget.value || null })
              }
            >
              <SubjectOptions locale={locale} subjects={subjects} />
            </select>
          </div>
        </td>
        <td {...CELL} className="import-kind">
          {t(`entry.${draft.kind}`)}
        </td>
        <td {...CELL} className="import-name">
          <p className={draft.note === '' ? 'hint' : 'row-title'}>
            {draft.note === '' ? t('import.noTitle') : capitalized(draft.note, locale)}
          </p>
          <p className="row-meta">{rowMeta(row, locale)}</p>
          <p className="row-meta">
            <q>{text.trim()}</q>
          </p>
        </td>
        <td {...CELL} className="import-status">
          {duplicate !== null && (
            <DuplicateWarning
              locale={locale}
              subjects={subjects}
              duplicate={duplicate}
              rows={rows}
            />
          )}
          {isPast && <p data-passed>{t('organizer.passed')}</p>}
          {source === 'ai' && (
            <p className="import-from-ai">
              <Glyph>◆</Glyph> {t('import.fromAi')}
            </p>
          )}
          {duplicate === null && !isPast && source === 'file' && (
            <p className="import-new">✓ {t('import.new')}</p>
          )}
        </td>
      </tr>
    );
  }
}
