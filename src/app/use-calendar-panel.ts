import { useEffect, useRef, useState } from 'react';
import { askModel } from '../ai/ask-model';
import type { CivilDate } from '../domain/calendar/civil-date';
import { buildLinesPrompt, parseLinesReply } from '../domain/organizer/ai-lines';
import { readDatedLines, type TextLine } from '../domain/organizer/dated-lines';
import { createEntry, type OrganizerEntry } from '../domain/organizer/entry';
import { isOnDevice, type ProviderSettings } from '../domain/tutor/provider';
import { extractDocument } from '../files/extract-document';
import { getApiKey } from '../secrets/keychain';
import { saveOrganizerChange } from '../storage/organizer';
import { type AppAction, type AppState, isWriting } from './app-state';
import type { OrganizerScreenProps } from './ChangeFailed';
import {
  type AiResult,
  checkRows,
  duplicateOfEntry,
  isSaving,
  linesForAi,
  type PanelAction,
  readEntry,
  toRows,
} from './calendar-panel';
import { readTextFailure, readTextFile, type TextFile, type TextRefusal } from './calendar-text';
import { useOnline } from './online';
import type { EntryChange } from './organizer-state';
import type { DroppedFile } from './use-dropped-file';
import { localDate } from './when';

export interface CalendarControls {
  readonly provider: ProviderSettings | null;
  readonly isOnline: boolean;
  /** While the open dialog is on the screen or the file is being read. */
  readonly isReading: boolean;
  readonly onPanel: (action: PanelAction) => void;
  readonly openEntry: (date: CivilDate) => void;
  readonly submitEntry: () => void;
  readonly chooseFile: () => void;
  readonly receiveDrop: (file: DroppedFile) => void;
  readonly importEntries: () => void;
  readonly readWithAi: () => void;
}

export interface CalendarScreenProps extends OrganizerScreenProps {
  readonly entries: readonly OrganizerEntry[];
  readonly controls: CalendarControls;
  readonly onEscape: () => void;
}

const newId = () => crypto.randomUUID();

/** The I/O of the calendar. It lives in `App`, so a request goes on while other screens show. */
export function useCalendarPanel(
  state: AppState,
  now: number,
  dispatch: (action: AppAction) => void,
  saveChange: (change: EntryChange) => Promise<void>,
): CalendarControls {
  const ready = state.status === 'ready' ? state : null;
  const panel = ready?.organizer.panel ?? null;
  const provider = ready?.session.saved.tutor.provider ?? null;
  const isOnline = useOnline();
  const [isReading, setIsReading] = useState(false);
  // A double click comes before the first click has rendered.
  const isBusy = useRef(false);

  const onPanel = (action: PanelAction) =>
    dispatch({ type: 'organizer', action: { type: 'panel', action } });
  const refuse = (refusal: TextRefusal | null) =>
    dispatch({ type: 'organizer', action: { type: 'refuse-file', refusal } });

  const request = useRef<{ readonly id: string; readonly controller: AbortController } | null>(
    null,
  );
  const asking = panel?.type === 'import' && panel.ai.name === 'asking' ? panel.ai.requestId : null;
  useEffect(() => {
    if (asking === null) return;
    // Whatever ends the question also ends the request: Cancel, another file or a closed preview.
    return () => {
      if (request.current?.id !== asking) return;
      request.current.controller.abort();
      request.current = null;
    };
  }, [asking]);

  function submitEntry() {
    if (ready === null || panel?.type !== 'entry' || isWriting(ready) || isBusy.current) return;
    const reading = readEntry(panel.fields);
    if (!reading.ok) return onPanel({ type: 'reject-entry', problem: reading.problem });
    const { entries } = ready.session.saved.organizer;
    if (panel.step.name !== 'confirming' && duplicateOfEntry(panel.fields, entries) !== null) {
      return onPanel({ type: 'confirm-entry' });
    }
    isBusy.current = true;
    onPanel({ type: 'save-entry' });
    const entry = createEntry(reading.draft, panel.id, Date.now());
    void saveChange({ type: 'save-entry', entry }).finally(() => {
      isBusy.current = false;
    });
  }

  function receive(file: TextFile | null) {
    if (ready === null || file === null) return;
    if (!file.ok) return refuse(file.refusal);
    try {
      const { read, unread } = readDatedLines(
        file.text,
        ready.session.saved.subjects,
        localDate(now),
      );
      if (read.length === 0 && unread.length === 0) return refuse('empty');
      const rows = toRows(read, 'file', newId);
      onPanel({ type: 'open-import', file: { id: newId(), fileName: file.name, rows, unread } });
    } catch {
      // The error can quote the file, so the log gets none of it.
      console.error('Reading the lines of a text file failed');
      refuse('unreadable');
    }
  }

  function chooseFile() {
    if (isReading) return;
    setIsReading(true);
    refuse(null);
    extractDocument()
      .then(
        (data) => receive(readTextFile(data)),
        (error: unknown) => refuse(readTextFailure(error)),
      )
      .finally(() => setIsReading(false));
  }

  function receiveDrop(file: DroppedFile) {
    if (isSaving(panel)) return;
    if (file.ok) receive(readTextFile(file.data));
    else refuse(readTextFailure(file.error));
  }

  async function importEntries() {
    if (ready === null || panel?.type !== 'import' || isWriting(ready) || isBusy.current) return;
    const { database, saved } = ready.session;
    const checked = checkRows(panel.rows, saved.organizer.entries, localDate(now)).filter(
      ({ isChecked }) => isChecked,
    );
    if (checked.length === 0) return;
    isBusy.current = true;
    onPanel({ type: 'save-import' });
    const at = Date.now();
    const added: OrganizerEntry[] = [];
    try {
      for (const { row } of checked) {
        const entry = createEntry(row.draft, row.id, at);
        await saveOrganizerChange(database, { type: 'save-entry', entry });
        added.push(entry);
      }
    } catch {
      // The error can quote the file, so the log gets none of it.
      console.error('Saving an imported entry failed');
    }
    isBusy.current = false;
    const isComplete = added.length === checked.length;
    dispatch({ type: 'entries-imported', entries: added, isComplete });
  }

  function readWithAi() {
    if (ready === null || provider === null || panel?.type !== 'import' || isSaving(panel)) return;
    if (request.current !== null || (!isOnline && !isOnDevice(provider))) return;
    const lines = linesForAi(panel);
    if (lines.length === 0) return;
    const { subjects } = ready.session.saved;
    const requestId = newId();
    const controller = new AbortController();
    request.current = { id: requestId, controller };
    onPanel({ type: 'ask-ai', requestId, lines: lines.map(({ number }) => number) });
    const ask = async (texts: readonly TextLine[]): Promise<AiResult> => {
      const prompt = buildLinesPrompt(texts, subjects, localDate(now));
      const reply = await askModel(
        { settings: provider, prompt, signal: controller.signal },
        { readKey: getApiKey, isOnline: () => navigator.onLine },
      );
      if (!reply.ok) return { type: 'failed', code: reply.code };
      const read = parseLinesReply(reply.text, texts, subjects);
      return read === null
        ? { type: 'unusable' }
        : { type: 'read', rows: toRows(read, 'ai', newId) };
    };
    ask(lines)
      .catch((): AiResult => {
        // The error can quote the lines, so the log gets none of it.
        console.error('Reading lines with a model failed');
        return { type: 'unusable' };
      })
      .then((result) => {
        if (request.current?.id === requestId) request.current = null;
        onPanel({ type: 'ai-ended', requestId, result });
      });
  }

  return {
    provider,
    isOnline,
    isReading,
    onPanel,
    openEntry: (date) => onPanel({ type: 'open-entry', id: newId(), date }),
    submitEntry,
    chooseFile,
    receiveDrop,
    importEntries: () => void importEntries(),
    readWithAi,
  };
}
