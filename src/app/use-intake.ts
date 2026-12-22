import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { chunkCharacters, distill } from '../ai/distill';
import { chunkDocument } from '../domain/kb-intake/chunks';
import { blankDraft } from '../domain/kb-intake/edit-intake';
import {
  editDraft,
  type IntakeDraft,
  newDraft,
  type UnfinishedSet,
} from '../domain/kb-intake/intake-draft';
import { type IntakeReview, reviewIntake } from '../domain/kb-intake/review-intake';
import {
  pastedTranscript,
  readExtraction,
  readExtractionFailure,
  type SourceResult,
} from '../domain/kb-intake/source-document';
import { isOnDevice, type ProviderSettings } from '../domain/tutor/provider';
import { extractDocument, extractDroppedDocument } from '../files/extract-document';
import { saveTextFile } from '../files/save-text-file';
import { githubClientId } from '../github/client-id';
import { tauriEnvironment } from '../github/tauri-environment';
import { getApiKey } from '../secrets/keychain';
import type { LocalDatabase } from '../storage/database';
import { saveIntakeDraft } from '../storage/intake-draft';
import type { AppAction, ApplyStep, AppState } from './app-state';
import type { ExportState } from './data-transfer';
import {
  type Account,
  canCancel,
  type Delivery,
  disconnect,
  isRunning,
  proposeOnGithub,
  readAccount,
} from './intake-delivery';
import {
  documentOf,
  type IntakeWork,
  isResting,
  NO_WORK,
  reusable,
  updateWork,
  versionOf,
} from './intake-run';
import { type DraftSaves, draftSaves, type SaveState } from './intake-saves';
import { applyIntakeDraft, newIntakeId, studySetFile, takenSubjectIds } from './intake-session';
import { useOnline } from './online';

/** Why the set cannot go anywhere yet. The last two stop only GitHub. */
export type IntakeObstacle = 'empty' | 'gates' | 'not-configured' | 'offline';

export interface Intake {
  readonly draft: IntakeDraft | null;
  readonly review: IntakeReview;
  readonly work: IntakeWork;
  readonly provider: ProviderSettings | null;
  readonly isOnline: boolean;
  /** Counts the sets that took the place of another, so the editor starts over with each. */
  readonly generation: number;
  readonly save: SaveState;
  readonly applying: ApplyStep;
  readonly exporting: ExportState;
  readonly isGithubConfigured: boolean;
  readonly account: Account;
  readonly delivery: Delivery;
  readonly obstacle: IntakeObstacle | null;
  readonly chooseFile: () => void;
  readonly writeTranscript: (text: string) => void;
  /** Returns whether the text is in use now. Otherwise it stays in the field. */
  readonly takeTranscript: () => boolean;
  readonly dropTranscript: () => void;
  /** Asks first when there is a set to lose. */
  readonly prepareNotes: () => void;
  readonly startBlank: () => void;
  readonly replace: () => void;
  readonly keep: () => void;
  readonly cancelNotes: () => void;
  /** Returns the version after the change, or null when nothing can change now. */
  readonly edit: (change: (set: UnfinishedSet) => UnfinishedSet) => IntakeDraft | null;
  readonly saveAgain: () => void;
  readonly apply: () => void;
  readonly exportFile: () => void;
  readonly propose: () => void;
  readonly send: () => void;
  readonly cancelDelivery: () => void;
  readonly checkAccount: () => void;
  readonly disconnect: () => void;
}

const CLIENT_ID = githubClientId();

/** The I/O of the material studio. It lives in `App`, so a run goes on while other screens show. */
export function useIntake(state: AppState, dispatch: (action: AppAction) => void): Intake {
  const ready = state.status === 'ready' ? state : null;
  const saved = ready?.session.saved ?? null;
  const draft = saved?.intakeDraft ?? null;
  const provider = saved?.tutor.provider ?? null;
  const isShown = ready?.screen.name === 'intake';
  const applying = ready?.screen.name === 'intake' ? ready.screen.applying : 'idle';

  const [work, act] = useReducer(updateWork, NO_WORK);
  const [generation, setGeneration] = useState(0);
  const generationNow = useRef(0);
  const [save, setSave] = useState<SaveState>('idle');
  const [exporting, setExporting] = useState<ExportState>('idle');
  const [account, setAccount] = useState<Account>('checking');
  const [delivery, setDelivery] = useState<Delivery>({ step: 'idle' });
  const isOnline = useOnline();
  const review = useMemo(() => reviewIntake(draft), [draft]);

  // What a request that ends later has to build on.
  const latest = useRef({ draft, taken: [] as readonly string[] });
  useLayoutEffect(() => {
    latest.current = { draft, taken: saved === null ? [] : takenSubjectIds(saved) };
  }, [draft, saved]);

  const saves = useRef<DraftSaves | null>(null);
  function savesIn(database: LocalDatabase): DraftSaves {
    saves.current ??= draftSaves(
      (next) => saveIntakeDraft(database, next),
      // While the student types, "saved" would otherwise be read out after every letter.
      (next) => setSave((shown) => (next === 'saving' && shown === 'saved' ? shown : next)),
    );
    return saves.current;
  }

  function put(next: IntakeDraft) {
    if (ready === null) return;
    latest.current = { ...latest.current, draft: next };
    dispatch({ type: 'intake-draft-changed', draft: next });
    savesIn(ready.session.database).save(next);
    setExporting((shown) => (shown === 'saving' ? shown : 'idle'));
    setDelivery((shown) =>
      shown.step === 'failed' || shown.step === 'confirming' ? { step: 'idle' } : shown,
    );
  }

  const putLatest = useRef(put);
  useLayoutEffect(() => {
    putLatest.current = put;
  });

  /** For a set that has nothing to do with the one before it. */
  function replaceDraft(next: IntakeDraft, by: 'notes' | 'blank') {
    const { draft: old, taken } = latest.current;
    const now = Math.max(Date.now(), (old?.updatedAt ?? 0) + 1);
    // Another set may have taken the id since the run started.
    putLatest.current({ ...editDraft(next, next.content, taken, now), updatedAt: now });
    generationNow.current += 1;
    setGeneration(generationNow.current);
    setDelivery((shown) => (isRunning(shown) ? shown : { step: 'idle' }));
    act({ type: 'replaced', by });
  }

  // The studio opens by itself for a file that was dropped on another screen.
  const acceptsFile = ready !== null && isResting(work.run);
  const listeningFor = acceptsFile ? work.run : null;
  useEffect(() => {
    if (listeningFor === null) return;
    let isListening = true;
    const listen = async () => {
      while (isListening) {
        let result: SourceResult | null;
        try {
          result = readExtraction(await extractDroppedDocument());
        } catch (error) {
          // Only the shell itself reports an error like this, and it would do so again at once.
          if (typeof error === 'string' || error instanceof Error) return;
          result = { ok: false, failure: readExtractionFailure(error) };
        }
        // Null is not a closed dialog here: a newer call has taken over.
        if (result === null) return;
        if (!isListening) return;
        act({ type: 'read-ended', result });
        dispatch({ type: 'go', section: 'intake', now: Date.now() });
      }
    };
    void listen();
    return () => {
      isListening = false;
    };
  }, [listeningFor, dispatch]);

  function chooseFile() {
    if (!isResting(work.run)) return;
    act({ type: 'read' });
    extractDocument().then(
      (data) => act({ type: 'read-ended', result: readExtraction(data) }),
      (error: unknown) =>
        act({ type: 'read-ended', result: { ok: false, failure: readExtractionFailure(error) } }),
    );
  }

  const isAppliedNow = useRef<Promise<void> | null>(null);
  const distilling = useRef<AbortController | null>(null);

  function startNotes() {
    const document = documentOf(work.run);
    if (provider === null || document === null || !isResting(work.run)) return;
    if (distilling.current !== null) return;
    const controller = new AbortController();
    distilling.current = controller;
    const chunks = chunkDocument(document, chunkCharacters(provider));
    const done = reusable(work.run, chunks);
    const replaced = versionOf(latest.current.draft);
    act({ type: 'start', provider, done, total: chunks.length });
    distill(
      {
        settings: provider,
        chunks,
        done,
        takenSubjectIds: latest.current.taken,
        signal: controller.signal,
        onProgress: (progress) => act({ type: 'progress', ...progress }),
      },
      { readKey: getApiKey, isOnline: () => navigator.onLine },
    )
      .then(async (result) => {
        if (result.status === 'ai' || result.status === 'unusable-reply') {
          return act({ type: 'stop', failure: result, done: result.done });
        }
        // The set that is being applied has to reach the subjects before another takes its place.
        await isAppliedNow.current;
        const copied = result.status === 'blocked' ? result.copied : [];
        const next = newDraft(result.set, copied, Date.now());
        if (versionOf(latest.current.draft) === replaced) return replaceDraft(next, 'notes');
        act({ type: 'arrive', draft: next, done: result.done });
      })
      .catch(() => {
        // The error can quote the material, so the log gets none of it.
        console.error('Preparing notes failed');
        act({ type: 'stop', failure: { status: 'unexpected' }, done });
      })
      .finally(() => {
        distilling.current = null;
      });
  }

  function startBlank() {
    replaceDraft(blankDraft(newIntakeId, latest.current.taken, Date.now()), 'blank');
  }

  const isConfigured = CLIENT_ID !== null;
  const obstacle = obstacleOf(draft, review, isConfigured, isOnline);
  const isBlocked = provider === null || (!isOnline && !isOnDevice(provider));

  function apply() {
    if (ready === null || review.ready === null || isAppliedNow.current !== null) return;
    const { database } = ready.session;
    dispatch({ type: 'applying', step: 'saving' });
    const run = async () => {
      // A save that ends later would put back the draft from before it was applied.
      await savesIn(database).finish();
      const { draft: current, taken } = latest.current;
      if (current === null) throw new RangeError('There is no study set to apply.');
      const applied = await applyIntakeDraft(database, current, taken, Date.now());
      latest.current = { draft: applied.saved.intakeDraft, taken: takenSubjectIds(applied.saved) };
      dispatch({ type: 'study-set-applied', ...applied });
      setSave('saved');
    };
    isAppliedNow.current = run()
      .catch(() => {
        // The error can quote the set, so the log gets none of it.
        console.error('Applying a study set failed');
        dispatch({ type: 'applying', step: 'failed' });
      })
      .finally(() => {
        isAppliedNow.current = null;
      });
  }

  function exportFile() {
    if (draft === null || review.ready === null || exporting === 'saving') return;
    const { fileName, text } = studySetFile(review.ready, draft.updatedAt, Date.now());
    setExporting('saving');
    saveTextFile(fileName, text).then(
      (isSaved) => setExporting(isSaved ? 'saved' : 'idle'),
      () => {
        console.error('Exporting a study set failed');
        setExporting('failed');
      },
    );
  }

  /** `at` is newer than the state, which a click can come before. */
  const sending = useRef<{ readonly controller: AbortController; at: Delivery } | null>(null);

  function send() {
    // A double click comes before the first click has rendered.
    if (obstacle !== null || sending.current !== null) return;
    const controller = new AbortController();
    const run = { controller, at: delivery };
    sending.current = run;
    const isCurrent = () => sending.current === run;
    const confirmed = generationNow.current;
    proposeOnGithub(
      {
        account,
        clientId: CLIENT_ID,
        readProposal: () => {
          const { draft: current } = latest.current;
          const { ready: set } = reviewIntake(current);
          // Nobody agreed to publish a set that took the place of this one during the sign-in.
          if (current === null || set === null || generationNow.current !== confirmed) return null;
          return { subject: set.subject, startedAt: current.updatedAt };
        },
        signal: controller.signal,
        onDelivery: (next) => {
          if (!isCurrent()) return;
          run.at = next;
          setDelivery(next);
        },
        onAccount: setAccount,
      },
      tauriEnvironment,
    )
      .catch(() => {
        // The error can hold a part of a request, so the log gets none of it.
        console.error('Sending a study set to GitHub failed');
        if (isCurrent()) setDelivery({ step: 'failed', code: 'unexpected' });
      })
      .finally(() => {
        if (isCurrent()) sending.current = null;
      });
  }

  function cancelDelivery() {
    if (!canCancel(sending.current?.at ?? delivery)) return;
    sending.current?.controller.abort();
    sending.current = null;
    setDelivery({ step: 'idle' });
  }

  // The keychain is not asked before the student opens this screen.
  const isAccountUnknown = isShown && isConfigured && account === 'checking';
  useEffect(() => {
    if (!isAccountUnknown) return;
    void readAccount().then((found) =>
      setAccount((known) => (known === 'checking' ? found : known)),
    );
  }, [isAccountUnknown]);

  return {
    draft,
    review,
    work,
    provider,
    isOnline,
    generation,
    save,
    applying,
    exporting,
    isGithubConfigured: isConfigured,
    account,
    delivery,
    obstacle,
    chooseFile,
    writeTranscript: (text) => act({ type: 'write-transcript', text }),
    takeTranscript: () => {
      if (!isResting(work.run)) return false;
      const result = pastedTranscript(work.transcript);
      act({ type: 'use-transcript', result });
      return result.ok;
    },
    dropTranscript: () => act({ type: 'drop-transcript' }),
    prepareNotes: () => {
      if (isBlocked) return;
      if (draft === null) startNotes();
      else act({ type: 'ask', question: 'notes' });
    },
    startBlank: () => {
      if (applying === 'saving') return;
      if (draft === null) startBlank();
      else act({ type: 'ask', question: 'blank' });
    },
    replace: () => {
      if (applying === 'saving') return;
      if (work.run.step === 'arrived' && work.question === null) {
        replaceDraft(work.run.draft, 'notes');
      } else if (work.question === 'blank') startBlank();
      else if (work.question === 'notes' && !isBlocked) startNotes();
    },
    keep: () => act({ type: 'keep' }),
    cancelNotes: () => distilling.current?.abort(),
    edit: (change) => {
      const { draft: current, taken } = latest.current;
      if (current === null || applying === 'saving') return null;
      const next = editDraft(current, change(current.content), taken, Date.now());
      if (next !== current) put(next);
      return next;
    },
    saveAgain: () => {
      if (draft !== null) put(draft);
    },
    apply,
    exportFile,
    propose: () => {
      if (obstacle === null && !isRunning(delivery)) setDelivery({ step: 'confirming' });
    },
    send,
    cancelDelivery,
    checkAccount: () => setAccount('checking'),
    disconnect: () => {
      setAccount('checking');
      void disconnect().then(setAccount);
    },
  };
}

function obstacleOf(
  draft: IntakeDraft | null,
  review: IntakeReview,
  isConfigured: boolean,
  isOnline: boolean,
): IntakeObstacle | null {
  if (draft === null) return 'empty';
  if (review.ready === null) return 'gates';
  if (!isConfigured) return 'not-configured';
  return isOnline ? null : 'offline';
}
