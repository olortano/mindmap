import type { DistillResult } from '../ai/distill';
import type { FinishedChunk } from '../domain/kb-intake/build-study-set';
import type { Chunk } from '../domain/kb-intake/chunks';
import type { IntakeDraft } from '../domain/kb-intake/intake-draft';
import type {
  SourceDocument,
  SourceFailure,
  SourceResult,
} from '../domain/kb-intake/source-document';
import type { ProviderSettings } from '../domain/tutor/provider';

export type DistillFailure = Exclude<DistillResult, { readonly status: 'ok' }>;

/** `unexpected` is an error in this app, which `distill` never reports by itself. */
export type StopReason =
  Exclude<DistillFailure, { readonly status: 'blocked' }> | { readonly status: 'unexpected' };

interface WithDocument {
  readonly document: SourceDocument;
  /** What the model has finished, so that another attempt does not ask for it again. */
  readonly done: readonly FinishedChunk[];
}

export interface StoppedRun extends WithDocument {
  readonly step: 'stopped';
  readonly failure: StopReason;
}

/** The text of the material is only here, in memory. */
export type RestingRun =
  | { readonly step: 'idle' }
  | ({ readonly step: 'ready' } & WithDocument)
  | StoppedRun
  /** The notes are in the draft. */
  | { readonly step: 'finished'; readonly document: SourceDocument };

export type IntakeRun =
  | RestingRun
  /** `before` comes back when the student closes the dialog or the file is refused. */
  | { readonly step: 'reading'; readonly before: RestingRun }
  | ({
      readonly step: 'distilling';
      /** Who gets the material, also when the student chooses another provider meanwhile. */
      readonly provider: ProviderSettings;
      readonly finished: number;
      readonly total: number;
    } & WithDocument)
  /** The draft changed during the run, so the student decides about the notes that wait here. */
  | ({ readonly step: 'arrived'; readonly draft: IntakeDraft } & WithDocument);

export interface IntakeWork {
  readonly run: IntakeRun;
  /** Why the last file or pasted text was refused. */
  readonly refusal: SourceFailure | null;
  /** What the student wants to put in the place of the draft and has not confirmed yet. */
  readonly question: 'notes' | 'blank' | null;
  /** What is in the field for a transcript and not in use yet. Only here, in memory. */
  readonly transcript: string;
}

export type IntakeWorkAction =
  | { readonly type: 'read' }
  /** Null when the student closed the dialog. */
  | { readonly type: 'read-ended'; readonly result: SourceResult | null }
  | { readonly type: 'write-transcript'; readonly text: string }
  | { readonly type: 'use-transcript'; readonly result: SourceResult }
  | { readonly type: 'drop-transcript' }
  | { readonly type: 'ask'; readonly question: 'notes' | 'blank' }
  | { readonly type: 'keep' }
  | {
      readonly type: 'start';
      readonly provider: ProviderSettings;
      readonly done: readonly FinishedChunk[];
      readonly total: number;
    }
  | { readonly type: 'progress'; readonly finished: number; readonly total: number }
  | {
      readonly type: 'stop';
      readonly failure: StopReason;
      readonly done: readonly FinishedChunk[];
    }
  | {
      readonly type: 'arrive';
      readonly draft: IntakeDraft;
      readonly done: readonly FinishedChunk[];
    }
  /** The draft was replaced: with the notes of this run, or with a blank one. */
  | { readonly type: 'replaced'; readonly by: 'notes' | 'blank' };

export const NO_WORK: IntakeWork = {
  run: { step: 'idle' },
  refusal: null,
  question: null,
  transcript: '',
};

export function updateWork(work: IntakeWork, action: IntakeWorkAction): IntakeWork {
  const { run, transcript } = work;
  const show = (next: IntakeRun): IntakeWork => ({
    run: next,
    refusal: null,
    question: null,
    transcript,
  });
  switch (action.type) {
    case 'read':
      return isResting(run) ? show({ step: 'reading', before: run }) : work;
    case 'read-ended': {
      // A dropped file comes without `read`, because the page cannot see it coming.
      const before = run.step === 'reading' ? run.before : run;
      const { result } = action;
      if (!isResting(before)) return work;
      if (result === null) return { ...work, run: before, refusal: null };
      if (!result.ok) return { ...show(before), refusal: result.failure };
      return show({ step: 'ready', document: result.document, done: [] });
    }
    case 'write-transcript':
      return { ...work, transcript: action.text };
    case 'use-transcript': {
      const { result } = action;
      if (!isResting(run)) return work;
      const next = updateWork(work, { type: 'read-ended', result });
      return result.ok ? { ...next, transcript: '' } : next;
    }
    case 'drop-transcript':
      return { ...work, refusal: null, transcript: '' };
    case 'ask':
      return { ...work, refusal: null, question: action.question };
    case 'keep':
      if (run.step !== 'arrived' || work.question !== null) return { ...work, question: null };
      return show({ step: 'ready', document: run.document, done: run.done });
    case 'start': {
      const document = documentOf(run);
      if (document === null || !isResting(run)) return work;
      const { provider, done, total } = action;
      return show({ step: 'distilling', document, provider, done, finished: done.length, total });
    }
    case 'progress':
      if (run.step !== 'distilling') return work;
      return { ...work, run: { ...run, finished: action.finished, total: action.total } };
    case 'stop': {
      if (run.step !== 'distilling') return work;
      const { failure, done } = action;
      return { ...work, run: { step: 'stopped', document: run.document, failure, done } };
    }
    case 'arrive': {
      if (run.step !== 'distilling') return work;
      const { draft, done } = action;
      return show({ step: 'arrived', document: run.document, draft, done });
    }
    case 'replaced': {
      const document = documentOf(run);
      if (action.by === 'blank' || document === null) return show(run);
      return show({ step: 'finished', document });
    }
  }
}

/** Whether another file or text can take the place of this one. */
export function isResting(run: IntakeRun): run is RestingRun {
  return run.step !== 'reading' && run.step !== 'distilling' && run.step !== 'arrived';
}

export function documentOf(run: IntakeRun): SourceDocument | null {
  if (run.step === 'reading') return documentOf(run.before);
  return run.step === 'idle' ? null : run.document;
}

/**
 * What an earlier attempt finished, if it fits the chunks of this one. Another provider can need
 * smaller chunks, and `distill` refuses those of other material.
 */
export function reusable(run: IntakeRun, chunks: readonly Chunk[]): readonly FinishedChunk[] {
  const done = run.step === 'ready' || run.step === 'stopped' ? run.done : [];
  return done.every(({ chunk }, index) => chunk.text === chunks[index]?.text) ? done : [];
}

/** Two drafts are the same version when this is equal. Null when there is no draft. */
export function versionOf(draft: IntakeDraft | null): number | null {
  return draft?.updatedAt ?? null;
}

export const INTAKE_STEPS = [1, 2, 3, 4] as const;
export type IntakeStep = (typeof INTAKE_STEPS)[number];

/** The last step is for a set that is on its way out: into the app or to GitHub. */
export function currentStep(run: IntakeRun, hasDraft: boolean, isLeaving: boolean): IntakeStep {
  if (run.step === 'distilling') return 2;
  if (hasDraft) return isLeaving ? 4 : 3;
  return documentOf(run) === null ? 1 : 2;
}
