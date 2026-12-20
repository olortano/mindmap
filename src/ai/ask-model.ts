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

/** Far above any real answer. Without it a broken server could fill the memory. */
const MAX_REPLY_BYTES = 2 * 1024 * 1024;

/** Shorter ones are dummies such as `none`, which local servers ask for. They are ordinary words. */
const MIN_SECRET_LENGTH = 12;

const LOOPBACK = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?:[:/]|$)/;

/**
 * Never rejects. A failure holds a code and a status only, because error texts from providers and
 * from fetch can repeat the API key.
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
    apiKey = await Promise.race([readApiKey(settings, environment), rejectOnAbort(signal)]);
  } catch {
    return failed(signal?.aborted ? 'cancelled' : 'keychain');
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
  if (body === null) return failed('bad-response', status);
  const reply = parseJson(body);
  const details = reply === undefined ? '' : body;
  const failure = status < 300 ? failureInside(reply, details) : failureOf(status, details);
  if (failure === 'rejected-key' && apiKey === null) return failed('missing-key', status);
  if (failure !== null) return failed(failure, status);

  const { text, ending } = format.read(reply);
  if (ending === 'refused') return failed('refused', status);
  if (text.trim() === '') return failed('bad-response', status);
  return {
    ok: true,
    // A custom server can send the key back, and the answer is stored in SQLite.
    text: isSecret(apiKey) ? text.replaceAll(apiKey, '[REDACTED]') : text,
    isTruncated: ending === 'truncated',
  };
}

function isSecret(apiKey: string | null): apiKey is string {
  return apiKey !== null && apiKey.length >= MIN_SECRET_LENGTH;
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

/** The keychain may wait for the student in a dialog that this app cannot close. */
function rejectOnAbort(signal: AbortSignal | undefined): Promise<never> {
  return new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
  });
}

async function post(
  url: string,
  headers: Headers,
  body: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<{ status: number; body: string | null } | 'timeout' | 'cancelled' | 'unreachable'> {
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
    return { status: response.status, body: await readBody(response) };
  } catch {
    if (signal?.aborted) return 'cancelled';
    return controller.signal.aborted ? 'timeout' : 'unreachable';
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/** Null when the reply is too long. */
async function readBody({ body }: Response): Promise<string | null> {
  if (body === null) return '';
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_REPLY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

function failed(code: AiFailureCode, status: number | null = null): AiReply {
  return { ok: false, code, status };
}
