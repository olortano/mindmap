import type { Finding } from '../domain/kb-contrib/finding';
import { type JsonString, jsonStrings } from '../domain/kb-contrib/json';
import { maskPrivateData } from '../domain/kb-contrib/personal-data';
import { buildStudySet, type FinishedChunk } from '../domain/kb-intake/build-study-set';
import { mentionsCalculation } from '../domain/kb-intake/calculation';
import { checkStudySet, type GateResult } from '../domain/kb-intake/check-study-set';
import type { Chunk } from '../domain/kb-intake/chunks';
import { copiedPassages } from '../domain/kb-intake/own-words';
import { buildIntakePrompt } from '../domain/kb-intake/prompt';
import {
  askForLess,
  askForRepair,
  describeCopied,
  describeFinding,
  describeProblem,
  type ReplyProblem,
} from '../domain/kb-intake/repair';
import { type ChunkContent, parseReply } from '../domain/kb-intake/reply';
import type { StudySetContent } from '../domain/kb-intake/study-set';
import { redactApiKeys } from '../domain/redaction/redact-api-keys';
import type { TutorPrompt } from '../domain/tutor/prompt';
import type { ProviderSettings } from '../domain/tutor/provider';
import type { ApiKeySecret } from '../secrets/api-key-secret';
import { type AiEnvironment, type AiFailureCode, askModel } from './ask-model';

export interface DistillRequest {
  readonly settings: ProviderSettings;
  /** From `chunkDocument` with the size from `chunkCharacters`. */
  readonly chunks: readonly Chunk[];
  /** The finished chunks of an earlier attempt with the same `chunks`, to go on from there. */
  readonly done?: readonly FinishedChunk[];
  readonly takenSubjectIds: readonly string[];
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: DistillProgress) => void;
}

export interface DistillProgress {
  readonly finished: number;
  readonly total: number;
}

type Outcome =
  | {
      readonly status: 'ok';
      readonly set: StudySetContent;
      readonly gates: readonly GateResult[];
    }
  /** The set breaks a rule and cannot be saved until the student corrects it. */
  | {
      readonly status: 'blocked';
      readonly set: StudySetContent;
      readonly gates: readonly GateResult[];
      readonly findings: readonly Finding[];
      readonly copied: readonly JsonString[];
    }
  | ChunkFailure;

export type ChunkFailure =
  | { readonly status: 'ai'; readonly code: AiFailureCode; readonly httpStatus: number | null }
  | { readonly status: 'unusable-reply'; readonly problems: readonly ReplyProblem[] };

/** `done` holds every finished chunk, so that another attempt does not ask for them again. */
export type DistillResult = Outcome & { readonly done: readonly FinishedChunk[] };

const CLOUD_CHARACTERS = 12_000;
/** Apps on the student's computer cut a longer prompt without a word about it. */
const LOCAL_CHARACTERS = 4_000;

/** Notes in two languages take a model much longer than an answer of the Tutor. */
const CLOUD_TIMEOUT_MS = 300_000;
const LOCAL_TIMEOUT_MS = 900_000;

export const MAX_REPAIRS = 2;

export function chunkCharacters({ baseUrl }: ProviderSettings): number {
  return baseUrl === null ? CLOUD_CHARACTERS : LOCAL_CHARACTERS;
}

export function notesTimeoutMs({ baseUrl }: ProviderSettings): number {
  return baseUrl === null ? CLOUD_TIMEOUT_MS : LOCAL_TIMEOUT_MS;
}

/** Turns course material into a study set, one request at a time. Rejects only on a wrong call. */
export async function distill(
  request: DistillRequest,
  environment: AiEnvironment,
): Promise<DistillResult> {
  const { chunks, takenSubjectIds, onProgress } = request;
  const done = [...(request.done ?? [])];
  if (done.some(({ chunk }, index) => chunk.text !== chunks[index]?.text)) {
    throw new RangeError('The finished chunks belong to other material.');
  }
  const asking = { ...environment, readKey: readingOnce(environment.readKey) };
  for (const chunk of chunks.slice(done.length)) {
    onProgress?.({ finished: done.length, total: chunks.length });
    const result = await distillChunk(chunk, done, request, asking);
    if ('status' in result) return { ...result, done };
    done.push(result);
  }
  const [first, ...later] = done;
  if (first === undefined) throw new RangeError('There is no material to distill.');
  onProgress?.({ finished: done.length, total: chunks.length });

  const set = buildStudySet([first, ...later], takenSubjectIds);
  const { findings, gates } = checkStudySet(set);
  const copied = done.flatMap((chunk) => chunk.copied);
  return findings.length === 0 && copied.length === 0
    ? { status: 'ok', set, gates, done }
    : { status: 'blocked', set, gates, findings, copied, done };
}

async function distillChunk(
  chunk: Chunk,
  done: readonly FinishedChunk[],
  { settings, signal }: DistillRequest,
  environment: AiEnvironment,
): Promise<FinishedChunk | ChunkFailure> {
  const earlier = done.map(({ content }) => content);
  const topicIds = new Set(earlier.flatMap(({ topics }) => topics.map(({ id }) => id)));
  const allowsExercises = mentionsCalculation(chunk.text);
  const prompt = buildIntakePrompt(chunk, earlier, chunkCharacters(settings) / 2, allowsExercises);
  const timeoutMs = notesTimeoutMs(settings);

  let next: TutorPrompt = prompt;
  let problems: readonly ReplyProblem[] = [];
  let best: { readonly finished: FinishedChunk; readonly mistakes: number } | null = null;
  for (let attempt = 0; attempt <= MAX_REPAIRS; attempt += 1) {
    const reply = await askModel(
      { settings, prompt: next, timeoutMs, ...(signal ? { signal } : {}) },
      environment,
    );
    if (!reply.ok) return { status: 'ai', code: reply.code, httpStatus: reply.status };
    const answer = redactApiKeys(reply.text);
    const parsed = parseReply(answer, topicIds, allowsExercises);
    if (!parsed.ok) {
      problems = reply.isTruncated
        ? [{ path: '', code: 'cut-off' }]
        : parsed.problems.map(({ path, code }) => ({ path: maskPrivateData(path), code }));
      next = reply.isTruncated
        ? askForLess(prompt)
        : askForRepair(prompt, answer, problems.map(describeProblem));
      continue;
    }
    const finished = finish(chunk, parsed.content);
    const mistakes = [
      ...newFindings(done, finished).map(describeFinding),
      ...finished.copied.map(describeCopied),
    ];
    if (mistakes.length === 0) return finished;
    if (best === null || mistakes.length < best.mistakes) {
      best = { finished, mistakes: mistakes.length };
    }
    next = askForRepair(prompt, answer, mistakes);
  }
  return best?.finished ?? { status: 'unusable-reply', problems };
}

function finish(chunk: Chunk, content: ChunkContent): FinishedChunk {
  return { chunk, content, copied: copiedPassages([chunk.text], jsonStrings(content)) };
}

/** What the gates say about this chunk alone, and not about a mistake that an earlier one left. */
function newFindings(done: readonly FinishedChunk[], finished: FinishedChunk): readonly Finding[] {
  const [first, ...later] = done;
  if (first === undefined) return checkStudySet(buildStudySet([finished], [])).findings;
  const before = checkStudySet(buildStudySet([first, ...later], [])).findings;
  const known = new Set(before.map((finding) => JSON.stringify(finding)));
  const after = checkStudySet(buildStudySet([first, ...later, finished], [])).findings;
  return after.filter((finding) => !known.has(JSON.stringify(finding)));
}

/** The keychain may ask the student for permission each time, and a lecture or a test takes many requests. */
export function readingOnce(readKey: AiEnvironment['readKey']): AiEnvironment['readKey'] {
  let saved: Promise<ApiKeySecret | null> | null = null;
  return (account) => {
    saved ??= readKey(account);
    return saved;
  };
}
