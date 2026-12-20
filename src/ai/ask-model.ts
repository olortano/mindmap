import type { TutorPrompt } from '../domain/tutor/prompt';
import { type CloudProvider, keyAccountOf, type ProviderSettings } from '../domain/tutor/provider';
import type { ApiKeySecret } from '../secrets/api-key-secret';
import { type AiFailureCode, failureInside, failureOf } from './failure';
import { parseJson } from './json';
import { anthropicFormat, geminiFormat, openAiFormat, type WireFormat } from './wire-format';

export type { AiFailureCode } from './failure';

export interface AiRequest {
  readonly settings: ProviderSettings;
  readonly prompt: TutorPrompt;
  /** Lets the student stop waiting. */
  readonly signal?: AbortSignal;
  /** Covers the request and the whole reply, but not a keychain dialog that waits for the student. */
  readonly timeoutMs?: number;
}

export interface AiEnvironment {
  readonly readKey: (account: string) => Promise<ApiKeySecret | null>;
  readonly isOnline: () => boolean;
}

export type AiReply =
  | { readonly ok: true; readonly text: string; readonly isTruncated: boolean }
  | {
      readonly ok: false;
      readonly code: AiFailureCode;
      /** The HTTP status, or null when no complete reply arrived. */
      readonly status: number | null;
    };

interface Service {
  readonly baseUrl: string;
  readonly format: WireFormat;
  readonly needsKey: boolean;
  readonly timeoutMs: number;
}

const REMOTE_TIMEOUT_MS = 120_000;
/** A local app may have to load the model into memory first. */
const LOCAL_TIMEOUT_MS = 300_000;

const cloudService = (baseUrl: string, format: WireFormat): Service => ({
  baseUrl,
  format,
  needsKey: true,
  timeoutMs: REMOTE_TIMEOUT_MS,
});

const CLOUD_SERVICES: Readonly<Record<CloudProvider, Service>> = {
  openai: cloudService('https://api.openai.com/v1', openAiFormat),
  xai: cloudService('https://api.x.ai/v1', openAiFormat),
  anthropic: cloudService('https://api.anthropic.com/v1', anthropicFormat),
  gemini: cloudService('https://generativelanguage.googleapis.com/v1beta', geminiFormat),
  openrouter: cloudService('https://openrouter.ai/api/v1', openAiFormat),
};

const LOOPBACK = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?:[:/]|$)/;

/**
 * Asks the chosen provider one question. Never rejects. A failure holds a code and a status only,
 * because error texts from providers and from fetch can repeat the API key.
 */
export async function askModel(request: AiRequest, environment: AiEnvironment): Promise<AiReply> {
  const { settings, prompt, signal } = request;
  const { baseUrl, format, needsKey, timeoutMs } = serviceOf(settings);
  const isOffline = () => !LOOPBACK.test(baseUrl) && !environment.isOnline();

  if (signal?.aborted) return failed('cancelled');
  // Comes before the key, so that the keychain does not ask for access when nothing can be sent.
  if (isOffline()) return failed('offline');

  let apiKey: string | null;
  try {
    apiKey = await readApiKey(settings, environment);
  } catch {
    return failed('keychain');
  }
  if (apiKey === null && needsKey) return failed('missing-key');
  if (signal?.aborted) return failed('cancelled');

  let headers: Headers;
  try {
    headers = new Headers({
      'Content-Type': 'application/json',
      ...format.headers,
      ...(apiKey === null ? {} : format.keyHeaders(apiKey)),
    });
  } catch {
    // The key has a character that no header can carry, such as a line break.
    return failed('rejected-key');
  }

  const exchange = await post(
    format.url(baseUrl, settings.model),
    headers,
    JSON.stringify(format.body(settings.model, prompt)),
    request.timeoutMs ?? timeoutMs,
    signal,
  );
  if (typeof exchange === 'string') {
    return failed(exchange === 'unreachable' && isOffline() ? 'offline' : exchange);
  }

  const { status, body } = exchange;
  const reply = parseJson(body);
  const failure = status < 300 ? failureInside(reply) : failureOf(status, reply);
  if (failure === 'rejected-key' && apiKey === null) return failed('missing-key', status);
  if (failure !== null) return failed(failure, status);

  const { text, ending } = format.read(reply);
  if (ending === 'refused') return failed('refused', status);
  if (text.trim() === '') return failed('bad-response', status);
  return {
    ok: true,
    // A custom server can send the key back, and the answer is stored in SQLite.
    text: apiKey === null ? text : text.replaceAll(apiKey, '[REDACTED]'),
    isTruncated: ending === 'truncated',
  };
}

function serviceOf(settings: ProviderSettings): Service {
  if (settings.baseUrl === null) return CLOUD_SERVICES[settings.provider];
  return {
    baseUrl: settings.baseUrl,
    format: openAiFormat,
    needsKey: false,
    timeoutMs: settings.provider === 'custom' ? REMOTE_TIMEOUT_MS : LOCAL_TIMEOUT_MS,
  };
}

async function readApiKey(
  settings: ProviderSettings,
  { readKey }: AiEnvironment,
): Promise<string | null> {
  const account = keyAccountOf(settings);
  const secret = account === null ? null : await readKey(account);
  return secret?.revealApiKey().trim() || null;
}

async function post(
  url: string,
  headers: Headers,
  body: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<{ status: number; body: string } | 'timeout' | 'cancelled' | 'unreachable'> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener('abort', stop);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
      // A redirect would carry the key to another host.
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
    return { status: response.status, body: await response.text() };
  } catch {
    if (signal?.aborted) return 'cancelled';
    return controller.signal.aborted ? 'timeout' : 'unreachable';
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

function failed(code: AiFailureCode, status: number | null = null): AiReply {
  return { ok: false, code, status };
}
