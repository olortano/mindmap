import type { CivilDate } from '../domain/calendar/civil-date';
import type { Organizer, OrganizerChange, OrganizerEntry } from '../domain/organizer/entry';
import {
  afterImport,
  type CalendarPanel,
  type EntryPanel,
  type FormAction,
  type PanelAction,
  updateForm,
  updatePanel,
} from './calendar-panel';
import type { TextRefusal } from './calendar-text';

export const CALENDAR_VIEWS = ['month', 'week'] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

/** No screen ticks the tasks of a day. The ticks that are saved still go into an export. */
export type EntryChange = Exclude<OrganizerChange, { readonly type: 'check' | 'uncheck' }>;

/** `rejected` is text that was sent but has no meaning yet. `failed` could not be saved. */
export type QuickAddInput =
  | { readonly name: 'typing' | 'rejected' | 'failed' }
  | { readonly name: 'saving'; readonly entryId: string };

export type EntryEvent = 'added' | 'saved' | 'removed' | 'restored' | 'completed' | 'reopened';

export type OrganizerMessage =
  | { readonly type: EntryEvent; readonly entry: OrganizerEntry }
  | { readonly type: 'imported'; readonly count: number }
  | { readonly type: 'not-saved'; readonly change: EntryChange };

export interface OrganizerState {
  readonly text: string;
  readonly input: QuickAddInput;
  /** Null follows today, also past midnight. */
  readonly day: CivilDate | null;
  readonly view: CalendarView;
  readonly message: OrganizerMessage | null;
  /** The last deleted entry. It can be brought back until the user leaves the screen. */
  readonly removed: OrganizerEntry | null;
  /** Open on the calendar. */
  readonly panel: CalendarPanel;
  /** Open among the assessments. */
  readonly form: EntryPanel | null;
  readonly refusal: TextRefusal | null;
}

export type OrganizerAction =
  | { readonly type: 'type'; readonly text: string; readonly isUnderstood: boolean }
  | { readonly type: 'reject' }
  | { readonly type: 'add'; readonly entryId: string }
  | { readonly type: 'choose-day'; readonly day: CivilDate | null }
  | { readonly type: 'choose-view'; readonly view: CalendarView }
  | { readonly type: 'panel'; readonly action: PanelAction }
  | { readonly type: 'form'; readonly action: FormAction }
  | { readonly type: 'refuse-file'; readonly refusal: TextRefusal | null };

const TYPING: QuickAddInput = { name: 'typing' };

export function startOrganizer(): OrganizerState {
  return {
    text: '',
    input: TYPING,
    day: null,
    view: 'month',
    message: null,
    removed: null,
    panel: null,
    form: null,
    refusal: null,
  };
}

/** What is typed stays. What was said about the last change belongs to the screen it was made on. */
export function leaveOrganizer(state: OrganizerState): OrganizerState {
  return { ...state, message: null, removed: null, refusal: null };
}

export function updateOrganizer(state: OrganizerState, action: OrganizerAction): OrganizerState {
  switch (action.type) {
    case 'choose-day':
      return { ...state, day: action.day };
    case 'choose-view':
      return { ...state, view: action.view };
    case 'refuse-file':
      return { ...state, refusal: action.refusal };
    case 'panel':
      return updatePanelOf(state, action.action);
    case 'form':
      return updateFormOf(state, action.action);
  }
  if (state.input.name === 'saving') return state;
  switch (action.type) {
    case 'type': {
      const isStillWrong =
        state.input.name === 'rejected' && !action.isUnderstood && action.text.trim() !== '';
      return {
        ...state,
        text: action.text,
        input: isStillWrong ? state.input : TYPING,
        message: withoutAdded(state.message),
      };
    }
    case 'reject':
      return { ...state, input: { name: 'rejected' } };
    case 'add':
      return { ...state, input: { name: 'saving', entryId: action.entryId } };
  }
}

function updatePanelOf(state: OrganizerState, action: PanelAction): OrganizerState {
  const panel = updatePanel(state.panel, action);
  if (panel === state.panel) return state;
  switch (action.type) {
    case 'open-entry':
      return { ...state, panel, message: withoutAdded(state.message) };
    case 'open-import':
      return { ...state, panel, message: withoutAdded(state.message), refusal: null };
    default:
      return { ...state, panel };
  }
}

function updateFormOf(state: OrganizerState, action: FormAction): OrganizerState {
  const form = updateForm(state.form, action);
  if (form === state.form) return state;
  const isOpened = action.type === 'open-entry' || action.type === 'open-saved';
  return { ...state, form, message: isOpened ? withoutAdded(state.message) : state.message };
}

function withoutAdded(message: OrganizerMessage | null): OrganizerMessage | null {
  switch (message?.type) {
    case 'added':
    case 'saved':
    case 'imported':
      return null;
    default:
      return message;
  }
}

export function withChange(
  state: OrganizerState,
  change: EntryChange,
  before: Organizer,
): OrganizerState {
  const message = messageOf(state, change, before);
  const next = { ...state, message, removed: removedAfter(change, state.removed) };
  if (isSavingEntry(state.panel, change)) return { ...next, panel: null, day: change.entry.date };
  const isEditedGone = change.type === 'remove-entry' && change.entry.id === state.form?.id;
  if (isEditedGone || isSavingEntry(state.form, change)) return { ...next, form: null };
  return message.type === 'added' ? { ...next, text: '', input: TYPING } : next;
}

export function withImport(
  state: OrganizerState,
  added: readonly OrganizerEntry[],
  isComplete: boolean,
): OrganizerState {
  const panel = afterImport(state.panel, added, isComplete);
  const [first] = added;
  if (panel !== null || first === undefined) return { ...state, panel };
  return {
    ...state,
    panel,
    day: first.date,
    message: { type: 'imported', count: added.length },
  };
}

function removedAfter(change: EntryChange, removed: OrganizerEntry | null): OrganizerEntry | null {
  if (change.type === 'remove-entry') return change.entry;
  return change.entry.id === removed?.id ? null : removed;
}

export function withFailedChange(state: OrganizerState, change: EntryChange): OrganizerState {
  const { panel, form } = state;
  if (isSavingEntry(panel, change)) {
    return { ...state, panel: { ...panel, step: { name: 'failed' } } };
  }
  if (isSavingEntry(form, change)) {
    return { ...state, form: { ...form, step: { name: 'failed' } } };
  }
  return isBeingAdded(state, change)
    ? { ...state, input: { name: 'failed' } }
    : { ...state, message: { type: 'not-saved', change } };
}

function messageOf(
  state: OrganizerState,
  change: EntryChange,
  { entries }: Organizer,
): Extract<OrganizerMessage, { type: EntryEvent }> {
  switch (change.type) {
    case 'remove-entry':
      return { type: 'removed', entry: change.entry };
    case 'save-entry': {
      const { entry } = change;
      if (isBeingAdded(state, change) || isSavingEntry(state.panel, change))
        return { type: 'added', entry };
      if (isSavingEntry(state.form, change)) return { type: 'saved', entry };
      if (!entries.some(({ id }) => id === entry.id)) return { type: 'restored', entry };
      return { type: entry.isCompleted ? 'completed' : 'reopened', entry };
    }
  }
}

function isBeingAdded({ input }: OrganizerState, change: EntryChange): boolean {
  return (
    change.type === 'save-entry' && input.name === 'saving' && input.entryId === change.entry.id
  );
}

function isSavingEntry(panel: CalendarPanel, change: EntryChange): panel is EntryPanel {
  return (
    change.type === 'save-entry' &&
    panel?.type === 'entry' &&
    panel.step.name === 'saving' &&
    panel.id === change.entry.id
  );
}
