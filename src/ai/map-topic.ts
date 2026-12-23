import type { Detail } from '../domain/course/map-details';
import { type MapWork, mistakesOf } from '../domain/course/model-check';
import { finishRequest } from '../domain/course/model-fix';
import { halvesOf, type MapRequestParts, requestsOf } from '../domain/course/model-material';
import { withReply } from '../domain/course/model-merge';
import { askForChanges, askForJson, buildMapPrompt } from '../domain/course/model-prompt';
import { EMPTY_CONTENT, type MapContent, parseMapReply } from '../domain/course/model-reply';
import type { TopicFile } from '../domain/course/topic';
import { mentionsCalculation } from '../domain/kb-intake/calculation';
import type { ReplyProblem } from '../domain/kb-intake/repair';
import { redactApiKeys } from '../domain/redaction/redact-api-keys';
import type { ProviderSettings } from '../domain/tutor/provider';
import { type AiEnvironment, askModel } from './ask-model';
import {
  type ChunkFailure,
  chunkCharacters,
  type DistillProgress,
  MAX_REPAIRS,
  notesTimeoutMs,
  readingOnce,
} from './distill';

export interface MapTopicRequest {
  readonly settings: ProviderSettings;
  readonly files: readonly TopicFile[];
  readonly signal?: AbortSignal;
  /** `total` grows when an answer is cut off and its request is split. */
  readonly onProgress?: (progress: DistillProgress) => void;
}

export type MapTopicResult =
  | {
      readonly status: 'ok';
      readonly content: MapContent;
      readonly quoted: readonly Detail[];
    }
  | { readonly status: 'empty' }
  | ChunkFailure;

/** On the student's computer long prompts are cut without a word about it. */
const CLOUD_EARLIER_CHARACTERS = 24_000;

/**
 * Turns the files of a topic into a map by the rules of docs/map-spec.md, one request at a time. The
 * notes of the material studio have other rules, because they are published: see `distill`.
 */
export async function mapTopic(
  { settings, files, signal, onProgress }: MapTopicRequest,
  environment: AiEnvironment,
): Promise<MapTopicResult> {
  const waiting = [...requestsOf(files, chunkCharacters(settings))];
  if (waiting.length === 0) return { status: 'empty' };
  const asking: Asking = {
    settings,
    environment: { ...environment, readKey: readingOnce(environment.readKey) },
    ...(signal ? { signal } : {}),
  };
  const quoted: Detail[] = [];
  let content = EMPTY_CONTENT;
  let finished = 0;
  for (let parts = waiting.shift(); parts !== undefined; parts = waiting.shift()) {
    onProgress?.({ finished, total: finished + 1 + waiting.length });
    const step = await mapParts({ parts, earlier: content }, asking);
    if (step.status === 'split') {
      waiting.unshift(...step.requests);
      continue;
    }
    if (step.status !== 'ok') return step;
    content = step.content;
    quoted.push(...step.quoted);
    finished += 1;
  }
  onProgress?.({ finished, total: finished });
  return { status: 'ok', content, quoted };
}

interface Asking {
  readonly settings: ProviderSettings;
  readonly environment: AiEnvironment;
  readonly signal?: AbortSignal;
}

type Step =
  | Extract<MapTopicResult, { readonly status: 'ok' }>
  /** The answer did not fit, so each half of the material gets its own. */
  | { readonly status: 'split'; readonly requests: readonly MapRequestParts[] }
  | ChunkFailure;

async function mapParts(work: MapWork, { settings, environment, signal }: Asking): Promise<Step> {
  const { parts, earlier } = work;
  const allowsExercises = mentionsCalculation(parts.map(({ text }) => text).join('\n'));
  const earlierCharacters =
    settings.baseUrl === null ? CLOUD_EARLIER_CHARACTERS : chunkCharacters(settings) / 2;
  const prompt = buildMapPrompt(parts, earlier, earlierCharacters, allowsExercises);
  const timeoutMs = notesTimeoutMs(settings);

  let next = prompt;
  let problem: ReplyProblem = { path: '', code: 'not-json' };
  let best: { readonly draft: MapContent; readonly mistakes: readonly string[] } | null = null;
  for (let attempt = 0; attempt <= MAX_REPAIRS; attempt += 1) {
    const reply = await askModel(
      { settings, prompt: next, timeoutMs, ...(signal ? { signal } : {}) },
      environment,
    );
    if (!reply.ok) return { status: 'ai', code: reply.code, httpStatus: reply.status };
    const answer = redactApiKeys(reply.text);
    const parsed = parseMapReply(answer, parts, allowsExercises);
    if (parsed === null) {
      if (reply.isTruncated || isCutOff(answer)) {
        const requests = halvesOf(parts);
        if (requests !== null) return { status: 'split', requests };
        problem = { path: '', code: 'cut-off' };
      } else if (best === null) {
        problem = { path: '', code: 'not-json' };
        next = askForJson(prompt, answer);
      }
      continue;
    }
    const draft = withReply(best?.draft ?? EMPTY_CONTENT, parsed.content, earlier);
    const mistakes = [...parsed.mistakes, ...mistakesOf(work, draft)];
    if (best === null || mistakes.length <= best.mistakes.length) best = { draft, mistakes };
    if (best.mistakes.length === 0) break;
    next = askForChanges(prompt, best.draft, parts, best.mistakes);
  }
  if (best === null) return { status: 'unusable-reply', problems: [problem] };
  const done = finishRequest(work, best.draft);
  return done === null
    ? { status: 'unusable-reply', problems: [{ path: 'topics', code: 'missing' }] }
    : { status: 'ok', ...done };
}

/** Some apps on the student's computer cut an answer without saying so. */
function isCutOff(answer: string): boolean {
  return /\{/.test(answer) && !/\}\s*(?:```\s*)?$/.test(answer);
}
