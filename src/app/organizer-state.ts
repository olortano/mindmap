import type { CivilDate } from '../domain/calendar/civil-date';
import type {
  Organizer,
  OrganizerChange,
  OrganizerEntry,
  StudyCheck,
} from '../domain/organizer/entry';

export const CALENDAR_VIEWS = ['month', 'week'] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

/** `rejected` is text that was sent but has no meaning yet. `failed` could not be saved. */
export type QuickAddInput =
  | { readonly name: 'typing' | 'rejected' | 'failed' }
  | { readonly name: 'saving'; readonly entryId: string };

export type EntryEvent = 'added' | 'removed' | 'restored' | 'completed' | 'reopened';

export type OrganizerMessage =
  | { readonly type: EntryEvent; readonly entry: OrganizerEntry }
  | { readonly type: 'checked' | 'unchecked'; readonly check: StudyCheck }
  | { readonly type: 'not-saved'; readonly change: OrganizerChange };

export interface OrganizerState {
  readonly text: string;
  readonly input: QuickAddInput;
  /** Null follows today, also past midnight. */
  readonly day: CivilDate | null;
  readonly view: CalendarView;
  readonly message: OrganizerMessage | null;
  /** The last deleted entry. It can be brought back until the user leaves the screen. */
  readonly removed: OrganizerEntry | null;
}

export type OrganizerAction =
  | { readonly type: 'type'; readonly text: string; readonly isUnderstood: boolean }
  | { readonly type: 'reject' }
  | { readonly type: 'add'; readonly entryId: string }
  | { readonly type: 'choose-day'; readonly day: CivilDate | null }
  | { readonly type: 'choose-view'; readonly view: CalendarView };

const TYPING: QuickAddInput = { name: 'typing' };

export function startOrganizer(): OrganizerState {
  return { text: '', input: TYPING, day: null, view: 'month', message: null, removed: null };
}

/** What is typed stays. What was said about the last change belongs to the screen it was made on. */
export function leaveOrganizer(state: OrganizerState): OrganizerState {
  return { ...state, message: null, removed: null };
}

export function updateOrganizer(state: OrganizerState, action: OrganizerAction): OrganizerState {
  switch (action.type) {
    case 'choose-day':
      return { ...state, day: action.day };
    case 'choose-view':
      return { ...state, view: action.view };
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
        message: state.message?.type === 'added' ? null : state.message,
      };
    }
    case 'reject':
      return { ...state, input: { name: 'rejected' } };
    case 'add':
      return { ...state, input: { name: 'saving', entryId: action.entryId } };
  }
}

export function withChange(
  state: OrganizerState,
  change: OrganizerChange,
  before: Organizer,
): OrganizerState {
  const message = messageOf(state, change, before);
  const next = { ...state, message, removed: removedAfter(change, state.removed) };
  return message.type === 'added' ? { ...next, text: '', input: TYPING } : next;
}

function removedAfter(
  change: OrganizerChange,
  removed: OrganizerEntry | null,
): OrganizerEntry | null {
  if (change.type === 'remove-entry') return change.entry;
  return change.type === 'save-entry' && change.entry.id === removed?.id ? null : removed;
}

export function withFailedChange(state: OrganizerState, change: OrganizerChange): OrganizerState {
  return isBeingAdded(state, change)
    ? { ...state, input: { name: 'failed' } }
    : { ...state, message: { type: 'not-saved', change } };
}

function messageOf(
  state: OrganizerState,
  change: OrganizerChange,
  { entries }: Organizer,
): Exclude<OrganizerMessage, { type: 'not-saved' }> {
  switch (change.type) {
    case 'check':
      return { type: 'checked', check: change.check };
    case 'uncheck':
      return { type: 'unchecked', check: change.check };
    case 'remove-entry':
      return { type: 'removed', entry: change.entry };
    case 'save-entry': {
      const { entry } = change;
      if (isBeingAdded(state, change)) return { type: 'added', entry };
      if (!entries.some(({ id }) => id === entry.id)) return { type: 'restored', entry };
      return { type: entry.isCompleted ? 'completed' : 'reopened', entry };
    }
  }
}

function isBeingAdded({ input }: OrganizerState, change: OrganizerChange): boolean {
  return (
    change.type === 'save-entry' && input.name === 'saving' && input.entryId === change.entry.id
  );
}
