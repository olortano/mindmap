import type { AiFailureCode } from '../ai/ask-model';
import {
  type CivilDate,
  type ClockTime,
  clockTime,
  parseCivilDate,
} from '../domain/calendar/civil-date';
import { MAX_LINES_PER_REQUEST } from '../domain/organizer/ai-lines';
import type { ReadLine, UnreadLine } from '../domain/organizer/dated-lines';
import { type Duplicate, findDuplicates } from '../domain/organizer/duplicates';
import {
  createEntry,
  DEFAULT_WEIGHTS,
  ENTRY_KINDS,
  type EntryDraft,
  type EntryKind,
  type OrganizerEntry,
  withDraft,
} from '../domain/organizer/entry';

export interface EntryFields {
  readonly title: string;
  readonly subjectId: string | null;
  readonly kind: EntryKind;
  /** What the date field holds: `YYYY-MM-DD`, or empty while the date is not complete. */
  readonly date: string;
  /** As typed. Empty for an entry without an hour. */
  readonly time: string;
  /** As typed. Null until then, and the usual share of the kind counts. */
  readonly weight: string | null;
}

export type EntryProblem = 'no-date' | 'no-name' | 'bad-time' | 'bad-weight';

export type EntryStep =
  | { readonly name: 'typing' | 'saving' | 'failed' }
  | { readonly name: 'rejected'; readonly problem: EntryProblem }
  /** The student sees what the entry repeats. Only from here does a repeated one get saved. */
  | { readonly name: 'confirming' };

/** The form of one entry. It edits when an entry with its id is saved, and adds one otherwise. */
export interface EntryPanel {
  readonly type: 'entry';
  /** The id the entry is saved under, so that another try after a failure cannot add it twice. */
  readonly id: string;
  readonly focusRequests: number;
  readonly fields: EntryFields;
  readonly step: EntryStep;
}

export interface ImportRow extends ReadLine {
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
  readonly triedByAi: readonly number[];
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

export type EntryAction =
  | { readonly type: 'open-entry'; readonly id: string; readonly date: CivilDate }
  | { readonly type: 'edit-entry'; readonly fields: Partial<EntryFields> }
  | { readonly type: 'reject-entry'; readonly problem: EntryProblem }
  | { readonly type: 'confirm-entry' }
  | { readonly type: 'save-entry' }
  | { readonly type: 'close' };

/** On the calendar, `open-entry` gives another date to a form that is open already. */
export type PanelAction =
  | EntryAction
  | { readonly type: 'open-import'; readonly file: ReadFile }
  | { readonly type: 'choose-row'; readonly id: string; readonly isChosen: boolean }
  | { readonly type: 'choose-subject'; readonly id: string; readonly subjectId: string | null }
  | { readonly type: 'save-import' }
  | { readonly type: 'ask-ai'; readonly requestId: string; readonly lines: readonly number[] }
  | { readonly type: 'ai-ended'; readonly requestId: string; readonly result: AiResult }
  | { readonly type: 'cancel-ai' };

/** Among the assessments, `open-entry` with the id of the open form only asks for the focus. */
export type FormAction =
  EntryAction | { readonly type: 'open-saved'; readonly entry: OrganizerEntry };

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
        triedByAi: [],
        step: { name: 'reviewing' },
        ai: { name: 'idle' },
      };
    case 'close':
      return null;
  }
  if (panel === null) return null;
  return panel.type === 'entry' ? updateEntry(panel, action) : updateImport(panel, action);
}

export function updateForm(form: EntryPanel | null, action: FormAction): EntryPanel | null {
  if (isSaving(form)) return form;
  switch (action.type) {
    case 'open-entry':
      return form?.id === action.id
        ? { ...form, focusRequests: form.focusRequests + 1 }
        : newForm(action.id, action.date);
    case 'open-saved':
      return formOf(action.entry);
    case 'close':
      return null;
  }
  return form && updateEntry(form, action);
}

type EditAction = Exclude<PanelAction, { readonly type: 'open-entry' | 'open-import' | 'close' }>;

function openEntry(panel: CalendarPanel, id: string, date: CivilDate): CalendarPanel {
  if (panel?.type === 'import') return panel;
  const form = panel ?? newForm(id, date);
  return {
    ...form,
    focusRequests: form.focusRequests + 1,
    fields: { ...form.fields, date },
    step: { name: 'typing' },
  };
}

function newForm(id: string, date: CivilDate): EntryPanel {
  return {
    type: 'entry',
    id,
    focusRequests: 0,
    fields: { title: '', subjectId: null, kind: ENTRY_KINDS[0], date, time: '', weight: null },
    step: { name: 'typing' },
  };
}

/** The saved share is written out, so that another kind does not change it. */
function formOf({ id, note, subjectId, kind, date, time, weight }: OrganizerEntry): EntryPanel {
  return {
    type: 'entry',
    id,
    focusRequests: 0,
    fields: { title: note, subjectId, kind, date, time: time ?? '', weight: String(weight) },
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
        triedByAi: [...panel.triedByAi, ...asked.filter((number) => !read.has(number))],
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

export function readEntry(fields: EntryFields): EntryReading {
  const { subjectId, kind } = fields;
  const date = parseCivilDate(fields.date);
  if (date === null) return { ok: false, problem: 'no-date' };
  const note = fields.title.trim().replace(/\s+/g, ' ');
  if (note === '' && subjectId === null && kind === 'deadline') {
    return { ok: false, problem: 'no-name' };
  }
  const time = readTime(fields.time);
  if (time === undefined) return { ok: false, problem: 'bad-time' };
  const weight = fields.weight === null ? DEFAULT_WEIGHTS[kind] : readWeight(fields.weight);
  if (weight === null) return { ok: false, problem: 'bad-weight' };
  return { ok: true, draft: { subjectId, kind, note, date, time, weight } };
}

/** Null without an hour, and undefined when no clock shows it. */
function readTime(text: string): ClockTime | null | undefined {
  if (text.trim() === '') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  return (match && clockTime(Number(match[1]), Number(match[2]))) ?? undefined;
}

function readWeight(text: string): number | null {
  const [, digits] = /^(\d+) ?%?$/.exec(text.trim()) ?? [];
  const weight = Number(digits);
  return weight >= 1 && weight <= 100 ? weight : null;
}

/** The saved entry that the form changes. Null for a form that adds one. */
export function editedEntry(
  form: EntryPanel,
  saved: readonly OrganizerEntry[],
): OrganizerEntry | null {
  return saved.find(({ id }) => id === form.id) ?? null;
}

/** What the entry in the form repeats. Null also while the form cannot be saved. */
export function duplicateOfEntry(
  { id, fields }: Pick<EntryPanel, 'id' | 'fields'>,
  saved: readonly OrganizerEntry[],
): Duplicate | null {
  const reading = readEntry(fields);
  if (!reading.ok) return null;
  const others = saved.filter((entry) => entry.id !== id);
  return findDuplicates([reading.draft], others)[0] ?? null;
}

export type Submission =
  | Extract<EntryAction, { readonly type: 'reject-entry' | 'confirm-entry' }>
  | { readonly type: 'save-entry'; readonly entry: OrganizerEntry };

/** What sending the form leads to. */
export function submissionOf(
  form: EntryPanel,
  saved: readonly OrganizerEntry[],
  now: number,
): Submission {
  const reading = readEntry(form.fields);
  if (!reading.ok) return { type: 'reject-entry', problem: reading.problem };
  if (form.step.name !== 'confirming' && duplicateOfEntry(form, saved) !== null) {
    return { type: 'confirm-entry' };
  }
  const edited = editedEntry(form, saved);
  const entry =
    edited === null
      ? createEntry(reading.draft, form.id, now)
      : withDraft(edited, reading.draft, now);
  return { type: 'save-entry', entry };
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

export function linesForAi({ unread, triedByAi }: ImportPanel): readonly UnreadLine[] {
  const fresh = unread.filter(({ number }) => !triedByAi.includes(number));
  return (fresh.length > 0 ? fresh : unread).slice(0, MAX_LINES_PER_REQUEST);
}

export function toRows(
  lines: readonly ReadLine[],
  source: ImportRow['source'],
  newId: () => string,
): readonly ImportRow[] {
  return lines.map((line) => ({ ...line, id: newId(), source, choice: null }));
}
