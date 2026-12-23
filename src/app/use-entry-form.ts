import { useRef } from 'react';
import { type AppAction, type AppState, isWriting, type ReadyState } from './app-state';
import {
  type EntryAction,
  type EntryPanel,
  editedEntry,
  type FormAction,
  submissionOf,
} from './calendar-panel';
import type { EntryChange } from './organizer-state';
import { localDate } from './when';

type SaveChange = (change: EntryChange) => Promise<void>;

export interface FormControls {
  readonly onForm: (action: FormAction) => void;
  readonly openNew: () => void;
  readonly submit: () => void;
}

/** Sends the form of an entry, on the calendar and among the assessments. */
export function useEntrySubmit(
  ready: ReadyState | null,
  form: EntryPanel | null,
  onAction: (action: EntryAction) => void,
  saveChange: SaveChange,
): () => void {
  // A double click comes before the first click has rendered.
  const isBusy = useRef(false);
  return () => {
    if (ready === null || form === null || isWriting(ready) || isBusy.current) return;
    const submission = submissionOf(form, ready.session.saved.organizer.entries, Date.now());
    if (submission.type !== 'save-entry') return onAction(submission);
    isBusy.current = true;
    onAction({ type: 'save-entry' });
    void saveChange(submission).finally(() => {
      isBusy.current = false;
    });
  };
}

/** The form among the assessments. */
export function useAssessmentForm(
  state: AppState,
  now: number,
  dispatch: (action: AppAction) => void,
  saveChange: SaveChange,
): FormControls {
  const ready = state.status === 'ready' ? state : null;
  const form = ready?.organizer.form ?? null;
  const onForm = (action: FormAction) =>
    dispatch({ type: 'organizer', action: { type: 'form', action } });

  function openNew() {
    if (ready === null) return;
    const isAdding =
      form !== null && editedEntry(form, ready.session.saved.organizer.entries) === null;
    // What is typed in an open form of a new entry stays.
    const id = isAdding ? form.id : crypto.randomUUID();
    onForm({ type: 'open-entry', id, date: localDate(now) });
  }

  return { onForm, openNew, submit: useEntrySubmit(ready, form, onForm, saveChange) };
}
