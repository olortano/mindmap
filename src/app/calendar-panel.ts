import type { AiFailureCode } from '../ai/ask-model';
import { type CivilDate, parseCivilDate } from '../domain/calendar/civil-date';
import { MAX_LINES_PER_REQUEST } from '../domain/organizer/ai-lines';
import type { ReadLine, UnreadLine } from '../domain/organizer/dated-lines';
import { type Duplicate, findDuplicates } from '../domain/organizer/duplicates';
import {
  DEFAULT_WEIGHTS,
  ENTRY_KINDS,
  type EntryDraft,
  type EntryKind,
  type OrganizerEntry,
} from '../domain/organizer/entry';

export interface EntryFields {
  readonly title: string;
  readonly subjectId: string | null;
  readonly kind: EntryKind;
  /** What the date field holds: `YYYY-MM-DD`, or empty while the date is not complete. */
  readonly date: string;
}

export type EntryProblem = 'no-date' | 'no-name';

export type EntryStep =
  | { readonly name: 'typing' | 'saving' | 'failed' }
  | { readonly name: 'rejected'; readonly problem: EntryProblem }
  /** The student sees what the entry repeats. Only from here does a repeated one get saved. */
  | { readonly name: 'confirming' };

export interface EntryPanel {
  readonly type: 'entry';
  /** The id the entry is saved under, so that another try after a failure cannot add it twice. */
  readonly id: string;
  /** Counts how many times a day was clicked, because each click leads to the form. */
  readonly openings: number;
  readonly fields: EntryFields;
  readonly step: EntryStep;
}

export interface ImportRow extends ReadLine {
  /** The id the entry is saved under, as in `EntryPanel`. */
  readonly id: string;
  readonly source: 'file' | 'ai';
  /** Null until the student decides about the row. */
  readonly choice: boolean | null;
}

export type ImportStep =
  | { readonly name: 'reviewing' | 'saving' }
  /** `added` were saved in the last try and are no longer in the rows. */
  | { readonly name: 'failed'; readonly added: number };

export type AiStep =
  | { readonly name: 'idle' | 'unusable' }
  | { readonly name: 'asking'; readonly requestId: string; readonly lines: readonly number[] }
  | { readonly name: 'failed'; readonly code: AiFailureCode }
  | { readonly name: 'done'; readonly count: number };

export type AiResult =
  | { readonly type: 'read'; readonly rows: readonly ImportRow[] }
  | { readonly type: 'failed'; readonly code: AiFailureCode }
  | { readonly type: 'unusable' };

export interface ImportPanel {
  readonly type: 'import';
  readonly id: string;
  readonly fileName: string;
  readonly rows: readonly ImportRow[];
  readonly unread: readonly UnreadLine[];
  /** The numbers of unread lines that the model could not read either. */
  readonly tried: readonly number[];
  readonly step: ImportStep;
  readonly ai: AiStep;
}

export type CalendarPanel = EntryPanel | ImportPanel | null;

export interface ReadFile {
  readonly id: string;
  readonly fileName: string;
  readonly rows: readonly ImportRow[];
  readonly unread: readonly UnreadLine[];
}

export type PanelAction =
  /** Opens the form, or gives another date to the one that is open. `id` is for a new form. */
  | { readonly type: 'open-entry'; readonly id: string; readonly date: CivilDate }
  | { readonly type: 'edit-entry'; readonly fields: Partial<EntryFields> }
  | { readonly type: 'reject-entry'; readonly problem: EntryProblem }
  | { readonly type: 'confirm-entry' }
  | { readonly type: 'save-entry' }
  | { readonly type: 'open-import'; readonly file: ReadFile }
  | { readonly type: 'choose-row'; readonly id: string; readonly isChosen: boolean }
  | { readonly type: 'choose-subject'; readonly id: string; readonly subjectId: string | null }
  | { readonly type: 'save-import' }
  | { readonly type: 'ask-ai'; readonly requestId: string; readonly lines: readonly number[] }
  | { readonly type: 'ai-ended'; readonly requestId: string; readonly result: AiResult }
  | { readonly type: 'cancel-ai' }
  | { readonly type: 'close' };

export function isSaving(panel: CalendarPanel): boolean {
  return panel?.step.name === 'saving';
}

export function updatePanel(panel: CalendarPanel, action: PanelAction): CalendarPanel {
  if (isSaving(panel)) return panel;
  switch (action.type) {
    case 'open-entry':
      return openEntry(panel, action.id, action.date);
    case 'open-import':
      return {
        type: 'import',
        ...action.file,
        tried: [],
        step: { name: 'reviewing' },
        ai: { name: 'idle' },
      };
    case 'close':
      return null;
  }
  if (panel === null) return null;
  return panel.type === 'entry' ? updateEntry(panel, action) : updateImport(panel, action);
}

type EditAction = Exclude<PanelAction, { readonly type: 'open-entry' | 'open-import' | 'close' }>;

function openEntry(panel: CalendarPanel, id: string, date: CivilDate): CalendarPanel {
  if (panel?.type === 'import') return panel;
  return {
    type: 'entry',
    id: panel?.id ?? id,
    openings: (panel?.openings ?? 0) + 1,
    fields: { title: '', subjectId: null, kind: ENTRY_KINDS[0], ...panel?.fields, date },
    step: { name: 'typing' },
  };
}

function updateEntry(panel: EntryPanel, action: EditAction): EntryPanel {
  switch (action.type) {
    case 'edit-entry':
      return { ...panel, fields: { ...panel.fields, ...action.fields }, step: { name: 'typing' } };
    case 'reject-entry':
      return { ...panel, step: { name: 'rejected', problem: action.problem } };
    case 'confirm-entry':
      return { ...panel, step: { name: 'confirming' } };
    case 'save-entry':
      return { ...panel, step: { name: 'saving' } };
    default:
      return panel;
  }
}

function updateImport(panel: ImportPanel, action: EditAction): ImportPanel {
  const { rows, ai } = panel;
  const changeRow = (id: string, change: (row: ImportRow) => ImportRow): ImportPanel => ({
    ...panel,
    rows: rows.map((row) => (row.id === id ? change(row) : row)),
  });
  switch (action.type) {
    case 'choose-row':
      return changeRow(action.id, (row) => ({ ...row, choice: action.isChosen }));
    case 'choose-subject': {
      const { subjectId } = action;
      return changeRow(action.id, (row) => ({ ...row, draft: { ...row.draft, subjectId } }));
    }
    case 'save-import':
      // An answer that came during the save would be lost when the preview closes.
      return { ...panel, step: { name: 'saving' }, ai: ai.name === 'asking' ? IDLE : ai };
    case 'ask-ai': {
      if (ai.name === 'asking') return panel;
      const { requestId, lines } = action;
      return { ...panel, ai: { name: 'asking', requestId, lines } };
    }
    case 'ai-ended':
      if (ai.name !== 'asking' || ai.requestId !== action.requestId) return panel;
      return withAiResult(panel, ai.lines, action.result);
    case 'cancel-ai':
      return ai.name === 'asking' ? { ...panel, ai: IDLE } : panel;
    default:
      return panel;
  }
}

const IDLE: AiStep = { name: 'idle' };

function withAiResult(panel: ImportPanel, asked: readonly number[], result: AiResult): ImportPanel {
  switch (result.type) {
    case 'failed':
      return {
        ...panel,
        ai: result.code === 'cancelled' ? IDLE : { name: 'failed', code: result.code },
      };
    case 'unusable':
      return { ...panel, ai: { name: 'unusable' } };
    case 'read': {
      const read = new Set(result.rows.map(({ number }) => number));
      return {
        ...panel,
        // At the end, so that a line of the file never counts as the copy of a line from the model.
        rows: [...panel.rows, ...result.rows],
        unread: panel.unread.filter(({ number }) => !read.has(number)),
        tried: [...panel.tried, ...asked.filter((number) => !read.has(number))],
        ai: { name: 'done', count: read.size },
      };
    }
  }
}

/** Null after everything was added. What failed stays in the preview for another try. */
export function afterImport(
  panel: CalendarPanel,
  added: readonly OrganizerEntry[],
  isComplete: boolean,
): CalendarPanel {
  if (panel?.type !== 'import' || isComplete) return null;
  const ids = new Set(added.map(({ id }) => id));
  return {
    ...panel,
    rows: panel.rows.filter(({ id }) => !ids.has(id)),
    step: { name: 'failed', added: ids.size },
  };
}

export type EntryReading =
  | { readonly ok: true; readonly draft: EntryDraft }
  | { readonly ok: false; readonly problem: EntryProblem };

export function readEntry({ title, subjectId, kind, date }: EntryFields): EntryReading {
  const day = parseCivilDate(date);
  if (day === null) return { ok: false, problem: 'no-date' };
  const note = title.trim().replace(/\s+/g, ' ');
  if (note === '' && subjectId === null && kind === 'deadline') {
    return { ok: false, problem: 'no-name' };
  }
  const weight = DEFAULT_WEIGHTS[kind];
  return { ok: true, draft: { subjectId, kind, note, date: day, time: null, weight } };
}

/** What the entry in the form repeats. Null also while the form cannot be saved. */
export function duplicateOfEntry(
  fields: EntryFields,
  saved: readonly OrganizerEntry[],
): Duplicate | null {
  const reading = readEntry(fields);
  return reading.ok ? (findDuplicates([reading.draft], saved)[0] ?? null) : null;
}

export interface CheckedRow {
  readonly row: ImportRow;
  readonly duplicate: Duplicate | null;
  readonly isPast: boolean;
  readonly isChecked: boolean;
}

export function checkRows(
  rows: readonly ImportRow[],
  saved: readonly OrganizerEntry[],
  today: CivilDate,
): readonly CheckedRow[] {
  const duplicates = findDuplicates(
    rows.map(({ draft }) => draft),
    saved,
  );
  return rows.map((row, index) => {
    const duplicate = duplicates[index] ?? null;
    const isPast = row.draft.date < today;
    return { row, duplicate, isPast, isChecked: row.choice ?? (duplicate === null && !isPast) };
  });
}

/** The lines for the next request. Those the model has already failed to read wait for the rest. */
export function linesForAi({ unread, tried }: ImportPanel): readonly UnreadLine[] {
  const fresh = unread.filter(({ number }) => !tried.includes(number));
  return (fresh.length > 0 ? fresh : unread).slice(0, MAX_LINES_PER_REQUEST);
}

export function toRows(
  lines: readonly ReadLine[],
  source: ImportRow['source'],
  newId: () => string,
): readonly ImportRow[] {
  return lines.map((line) => ({ ...line, id: newId(), source, choice: null }));
}
