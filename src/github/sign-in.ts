import { at } from '../domain/decoding/json';
import { ApiKeySecret } from '../secrets/api-key-secret';
import { deleteGithubToken, saveGithubToken } from '../secrets/github-token';
import type { ClientId } from './client-id';
import type { GithubEnvironment } from './environment';
import { failed, type GithubFailure, type GithubFailureCode, GithubStop, settle } from './failure';
import { contentOf, type GithubReply, requestGithub } from './request';

export interface SignInRequest {
  /** From `githubClientId`. */
  readonly clientId: ClientId | null;
  readonly signal?: AbortSignal;
  /** Called once, when the student can type the code on GitHub. */
  readonly onCode: (code: SignInCode) => void;
}

export interface SignInCode {
  readonly userCode: string;
  readonly verificationUri: typeof VERIFICATION_URI;
  readonly expiresInSeconds: number;
}

export type SignInResult = { readonly ok: true } | GithubFailure;

interface DeviceFlow extends SignInCode {
  /** Whoever holds it can collect the token, so it never leaves this file. */
  readonly deviceCode: string;
  readonly intervalSeconds: number;
}

const VERIFICATION_URI = 'https://github.com/login/device';
const CODE_URL = 'https://github.com/login/device/code';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
/** Enough to fork a public repository and to open a pull request. */
const SCOPE = 'public_repo';

const TOKEN = /^[\x21-\x7e]{16,1024}$/;
const SLOW_DOWN_SECONDS = 5;

/** The answers of GitHub that end the wait for the student. */
const ENDINGS: ReadonlyMap<unknown, GithubFailureCode> = new Map([
  ['access_denied', 'denied'],
  ['expired_token', 'expired'],
  ['incorrect_client_credentials', 'not-configured'],
  ['device_flow_disabled', 'not-configured'],
  ['incorrect_device_code', 'rejected-request'],
  ['unsupported_grant_type', 'rejected-request'],
]);

/** Passing trouble with the connection. The code of the student is still good. */
const RETRIED: ReadonlySet<GithubFailureCode> = new Set([
  'offline',
  'unreachable',
  'timeout',
  'github-error',
  'rate-limited',
]);

type Post = (url: string, parameters: Readonly<Record<string, string>>) => Promise<GithubReply>;

/** Signs in with the OAuth device flow and leaves the token in the OS keychain. */
export function signIn(
  { clientId, signal, onCode }: SignInRequest,
  environment: GithubEnvironment,
): Promise<SignInResult> {
  return settle(async () => {
    if (clientId === null) return failed('not-configured');
    const post: Post = (url, parameters) =>
      requestGithub(
        {
          method: 'POST',
          url,
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({ client_id: clientId, ...parameters }).toString(),
          signal,
        },
        environment,
      );
    const flow = await startFlow(post);
    const { userCode, verificationUri, expiresInSeconds } = flow;
    onCode({ userCode, verificationUri, expiresInSeconds });
    const token = await waitForToken(flow, post, environment, signal);
    await saveGithubToken(token);
    return { ok: true };
  });
}

/**
 * Removes the token from this device. GitHub would take it back only from an app with a client
 * secret, so the student does that in the settings of the GitHub account.
 */
export function signOut(): Promise<SignInResult> {
  return settle(async () => {
    await deleteGithubToken();
    return { ok: true };
  });
}

async function startFlow(post: Post): Promise<DeviceFlow> {
  const reply = await post(CODE_URL, { scope: SCOPE });
  // Nothing but the client ID can be wrong in this request.
  if (reply.status === 400 || reply.status === 401 || reply.status === 404) {
    throw new GithubStop(failed('not-configured', reply.status));
  }
  const content = contentOf(reply);
  const ending = ENDINGS.get(at(content, 'error'));
  if (ending !== undefined) throw new GithubStop(failed(ending, reply.status));

  const deviceCode = at(content, 'device_code');
  const userCode = at(content, 'user_code');
  const expiresInSeconds = secondsOf(at(content, 'expires_in'), 3600);
  if (
    typeof deviceCode !== 'string' ||
    deviceCode === '' ||
    typeof userCode !== 'string' ||
    !/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(userCode) ||
    at(content, 'verification_uri') !== VERIFICATION_URI ||
    expiresInSeconds === null
  ) {
    throw new GithubStop(failed('bad-response', reply.status));
  }
  const intervalSeconds = secondsOf(at(content, 'interval'), 60) ?? 5;
  return {
    deviceCode,
    userCode,
    verificationUri: VERIFICATION_URI,
    expiresInSeconds,
    intervalSeconds,
  };
}

async function waitForToken(
  { deviceCode, expiresInSeconds, intervalSeconds }: DeviceFlow,
  post: Post,
  environment: GithubEnvironment,
  signal: AbortSignal | undefined,
): Promise<ApiKeySecret> {
  let interval = intervalSeconds;
  for (let waited = interval; waited < expiresInSeconds; waited += interval) {
    await environment.wait(interval * 1000, signal);
    const reply = await post(TOKEN_URL, {
      device_code: deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    if (!reply.ok) {
      if (!RETRIED.has(reply.code)) throw new GithubStop(reply);
      if (reply.code === 'rate-limited') interval += SLOW_DOWN_SECONDS;
      continue;
    }
    const token = at(reply.content, 'access_token');
    if (typeof token === 'string' && TOKEN.test(token)) return new ApiKeySecret(token);

    const error = at(reply.content, 'error');
    if (error === 'slow_down') {
      const asked = secondsOf(at(reply.content, 'interval'), 60) ?? 0;
      interval = Math.max(interval + SLOW_DOWN_SECONDS, asked);
    } else if (error !== 'authorization_pending') {
      throw new GithubStop(failed(ENDINGS.get(error) ?? 'bad-response', reply.status));
    }
  }
  throw new GithubStop(failed('expired'));
}

function secondsOf(value: unknown, longest: number): number | null {
  return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= longest
    ? Number(value)
    : null;
}
