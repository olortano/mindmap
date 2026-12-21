import { parseJson } from '../domain/decoding/json';
import type { GithubEnvironment } from './environment';
import { failed, type GithubFailure, type GithubFailureCode, GithubStop } from './failure';

export interface GithubRequest {
  readonly method: 'GET' | 'POST' | 'PATCH';
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly signal: AbortSignal | undefined;
}

export type GithubReply =
  { readonly ok: true; readonly status: number; readonly content: unknown } | GithubFailure;

/** Covers one request and its whole reply. */
const TIMEOUT_MS = 30_000;

/** Far above any real answer. Without it a broken server could fill the memory. */
const MAX_REPLY_BYTES = 2 * 1024 * 1024;

const SECONDARY_LIMIT = /secondary rate limit/i;
/** GitHub says so when a commit brings a workflow file that the fork does not have yet. */
const WORKFLOW_REFUSED = /refusing to allow[^"]{0,200}workflow/i;

/**
 * Never rejects. A failure holds a code and a status only, because replies and the errors of the
 * HTTP client can repeat the token.
 */
export async function requestGithub(
  { signal, ...request }: GithubRequest,
  environment: GithubEnvironment,
): Promise<GithubReply> {
  const obstacle = obstacleTo(environment, signal);
  if (obstacle !== null) return obstacle;

  const exchange = await exchangeWithin(TIMEOUT_MS, request, environment, signal);
  if (typeof exchange === 'string') {
    const isOffline = exchange === 'unreachable' && !environment.isOnline();
    return failed(isOffline ? 'offline' : exchange);
  }
  const { status, headers, body } = exchange;
  const code = failureOf(status, headers, body ?? '');
  if (code !== null) return failed(code, status);
  const content = body === null ? undefined : parseJson(body);
  return content === undefined ? failed('bad-response', status) : { ok: true, status, content };
}

/** Why nothing can be sent now. */
export function obstacleTo(
  { isOnline }: GithubEnvironment,
  signal: AbortSignal | undefined,
): GithubFailure | null {
  if (signal?.aborted) return failed('cancelled');
  return isOnline() ? null : failed('offline');
}

/** What GitHub sent, or the end of the whole run. */
export function contentOf(reply: GithubReply): unknown {
  if (!reply.ok) throw new GithubStop(reply);
  return reply.content;
}

async function exchangeWithin(
  timeoutMs: number,
  { url, ...request }: Omit<GithubRequest, 'signal'>,
  { send }: GithubEnvironment,
  signal: AbortSignal | undefined,
): Promise<
  | { readonly status: number; readonly headers: Headers; readonly body: string | null }
  | 'timeout'
  | 'cancelled'
  | 'unreachable'
> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, timeoutMs);
  signal?.addEventListener('abort', stop);
  try {
    const response = await send(url, {
      ...request,
      signal: controller.signal,
      // A redirect would carry the token to another host.
      redirect: 'error',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
    const { status, headers } = response;
    return { status, headers, body: await readBody(response) };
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

function failureOf(status: number, headers: Headers, body: string): GithubFailureCode | null {
  if (status === 401) return 'rejected-token';
  if (status === 429 || (status === 403 && isRateLimit(headers, body))) return 'rate-limited';
  if (status >= 500) return 'github-error';
  if (status >= 400) return WORKFLOW_REFUSED.test(body) ? 'fork-outdated' : 'rejected-request';
  return status >= 300 ? 'bad-response' : null;
}

function isRateLimit(headers: Headers, body: string): boolean {
  return (
    headers.get('X-RateLimit-Remaining') === '0' ||
    headers.has('Retry-After') ||
    SECONDARY_LIMIT.test(body)
  );
}
