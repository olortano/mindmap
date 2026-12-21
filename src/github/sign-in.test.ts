import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GITHUB_TOKEN,
  type GithubHarness,
  githubHarness,
  piecesIn,
  recordConsole,
} from '../testing/github-harness';
import { type MockAiServer, type MockAnswer, mockAiServer } from '../testing/mock-ai-server';
import { type MockKeychain, mockKeychain } from '../testing/mock-keychain';
import { githubClientId } from './client-id';
import type { GithubEnvironment } from './environment';
import { type SignInCode, type SignInRequest, signIn, signOut } from './sign-in';

const CLIENT_ID = 'Ov23liTestOnly012345';
const DEVICE_CODE = '3584d83530557fdd1f46af8289938c8ef79f9dc5';
const USER_CODE = 'WDJB-MJHT';
const CODE = {
  device_code: DEVICE_CODE,
  user_code: USER_CODE,
  verification_uri: 'https://github.com/login/device',
  expires_in: 900,
  interval: 5,
};
const TOKEN_REPLY = { access_token: GITHUB_TOKEN, token_type: 'bearer', scope: 'public_repo' };
const PENDING = { error: 'authorization_pending', error_description: `Wait for ${DEVICE_CODE}` };

const servers: MockAiServer[] = [];
let keychain: MockKeychain;
let printed: string[];

beforeEach(() => {
  keychain = mockKeychain();
  printed = recordConsole();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

type Answer = MockAnswer | (() => MockAnswer);
const json = (value: unknown, status = 200): MockAnswer => ({
  status,
  body: JSON.stringify(value),
});

/** Answers the first request with `code`, and the polls with `polls`, the last one repeatedly. */
async function github(code: Answer, ...polls: Answer[]): Promise<MockAiServer> {
  let requests = 0;
  const server = await mockAiServer(() => {
    const answer = requests === 0 ? code : (polls[requests - 1] ?? polls.at(-1) ?? json({}, 500));
    requests += 1;
    return typeof answer === 'function' ? answer() : answer;
  });
  servers.push(server);
  return server;
}

interface Outcome extends GithubHarness {
  readonly result: unknown;
  readonly codes: readonly SignInCode[];
}

/** Every test signs in through here, so no outcome and no console line may ever hold a secret. */
async function start(
  server: MockAiServer,
  request: Partial<SignInRequest> = {},
  changes: Partial<GithubEnvironment> = {},
): Promise<Outcome> {
  const harness = githubHarness(server, changes);
  const codes: SignInCode[] = [];
  const result = await signIn(
    { clientId: githubClientId(CLIENT_ID), onCode: (code) => codes.push(code), ...request },
    harness.environment,
  );
  const visible = JSON.stringify([result, codes, harness.sent]) + printed.join();
  expect(piecesIn(visible, GITHUB_TOKEN)).toEqual([]);
  expect(piecesIn(visible, DEVICE_CODE)).toEqual([]);
  expect(printed).toEqual([]);
  return { ...harness, result, codes };
}

const failure = (code: string, status: number | null = null) => ({ ok: false, code, status });

it('signs in and leaves the token only in the keychain', async () => {
  const server = await github(json(CODE), json(PENDING), json(PENDING), json(TOKEN_REPLY));
  const { result, codes, sent, waits, inits } = await start(server);

  expect(result).toEqual({ ok: true });
  expect([...keychain.keys]).toEqual([['github', GITHUB_TOKEN]]);
  expect(codes).toEqual([
    {
      userCode: USER_CODE,
      verificationUri: 'https://github.com/login/device',
      expiresInSeconds: 900,
    },
  ]);
  expect(waits).toEqual([5000, 5000, 5000]);
  const poll = 'POST https://github.com/login/oauth/access_token';
  expect(sent).toEqual(['POST https://github.com/login/device/code', poll, poll, poll]);
  for (const init of inits) {
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit', cache: 'no-store' });
  }
  for (const { headers } of server.requests) {
    expect(headers).toMatchObject({
      accept: 'application/json',
      'content-type': 'application/x-www-form-urlencoded',
    });
    expect(headers).not.toHaveProperty('authorization');
  }
  expect(
    server.requests.slice(0, 2).map(({ body }) => Object.fromEntries(new URLSearchParams(body))),
  ).toEqual([
    { client_id: CLIENT_ID, scope: 'public_repo' },
    {
      client_id: CLIENT_ID,
      device_code: DEVICE_CODE,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    },
  ]);
});

describe('the client ID', () => {
  it.each([
    undefined,
    null,
    '',
    ' ',
    'short',
    `${CLIENT_ID} `,
    'https://github.com',
    'a'.repeat(65),
    42,
  ])('counts %j as not configured and sends nothing', async (value) => {
    // `undefined` would read the setting of the machine that runs the test.
    const clientId = value === undefined ? null : githubClientId(value);
    expect(clientId).toBeNull();
    const { result, sent } = await start(await github(json(CODE)), { clientId });
    expect(result).toEqual(failure('not-configured'));
    expect(sent).toEqual([]);
  });

  it('comes from the build', () => {
    vi.stubEnv('VITE_GITHUB_OAUTH_CLIENT_ID', CLIENT_ID);
    expect(githubClientId()).toBe(CLIENT_ID);
    vi.stubEnv('VITE_GITHUB_OAUTH_CLIENT_ID', '');
    expect(githubClientId()).toBeNull();
    vi.unstubAllEnvs();
  });

  it.each([
    ['an unknown app', json({ error: 'Not Found' }, 404), 404],
    ['an app without device flow', json({ error: 'device_flow_disabled' }, 400), 400],
    ['an app without device flow, with status 200', json({ error: 'device_flow_disabled' }), 200],
  ])('is not configured for %s', async (_name, answer, status) => {
    const { result, codes } = await start(await github(answer));
    expect(result).toEqual(failure('not-configured', status));
    expect(codes).toEqual([]);
  });
});

describe('how the wait for the student ends', () => {
  it.each([
    ['access_denied', 'denied'],
    ['expired_token', 'expired'],
    ['incorrect_client_credentials', 'not-configured'],
    ['device_flow_disabled', 'not-configured'],
    ['incorrect_device_code', 'rejected-request'],
    ['unsupported_grant_type', 'rejected-request'],
    [`something about ${DEVICE_CODE}`, 'bad-response'],
    [undefined, 'bad-response'],
  ])('ends on %s with %s', async (error, code) => {
    const { result, sent } = await start(await github(json(CODE), json(PENDING), json({ error })));
    expect(result).toEqual(failure(code, 200));
    expect(sent).toHaveLength(3);
    expect(keychain.keys.size).toBe(0);
  });

  it('slows down by 5 seconds each time, or to what GitHub asks for', async () => {
    const slow = { error: 'slow_down' };
    const server = await github(
      json(CODE),
      json(slow),
      json({ ...slow, interval: 10 }),
      json({ ...slow, interval: 30 }),
      json(PENDING),
      json(TOKEN_REPLY),
    );
    const { result, waits } = await start(server);
    expect(result).toEqual({ ok: true });
    expect(waits).toEqual([5000, 10_000, 15_000, 30_000, 30_000]);
  });

  it('stops by itself when the code expires, without asking too often', async () => {
    const { result, waits } = await start(
      await github(json({ ...CODE, expires_in: 32, interval: 10 }), json(PENDING)),
    );
    expect(result).toEqual(failure('expired'));
    expect(waits).toEqual([10_000, 10_000, 10_000]);
  });

  it('waits 5 seconds when GitHub names no interval', async () => {
    const { interval: _, ...code } = CODE;
    const { waits } = await start(await github(json(code), json(TOKEN_REPLY)));
    expect(waits).toEqual([5000]);
  });
});

describe('a connection that fails', () => {
  it('sends nothing while offline', async () => {
    const server = await github(json(CODE));
    const { result, sent } = await start(server, {}, { isOnline: () => false });
    expect(result).toEqual(failure('offline'));
    expect(sent).toEqual([]);
  });

  it.each([
    ['unreachable', true, 'unreachable'],
    ['offline', false, 'offline'],
  ])('reports %s when the first request fails', async (_name, isOnlineAfter, code) => {
    const server = await github(json(CODE));
    const isOnline = vi.fn(() => isOnlineAfter).mockReturnValueOnce(true);
    const send = async () => {
      throw new Error(`error sending request with ${CLIENT_ID}`);
    };
    const { result } = await start(server, {}, { send, isOnline });
    expect(result).toEqual(failure(code));
  });

  it('keeps polling through lost connections and server errors', async () => {
    const server = await github(
      json(CODE),
      json({}, 502),
      { status: 429, body: 'Too many requests' },
      json(TOKEN_REPLY),
    );
    let polls = 0;
    const { environment } = githubHarness(server);
    // Asked before every request, and once more after a failed one.
    const online = [true, true, true, false];
    const { result, waits, sent } = await start(
      server,
      {},
      {
        send: async (url, init) => {
          if (url.endsWith('access_token')) polls += 1;
          if (polls === 1) throw new Error('connection reset');
          return environment.send(url, init);
        },
        isOnline: () => online.shift() ?? true,
      },
    );
    expect(result).toEqual({ ok: true });
    // Lost, offline, 502, 429, token.
    expect(waits).toEqual([5000, 5000, 5000, 5000, 10_000]);
    expect(sent.filter((line) => line.endsWith('access_token'))).toHaveLength(4);
  });

  it('gives up on a code that expires while the network is away', async () => {
    const online = [true];
    const { result, sent } = await start(
      await github(json({ ...CODE, expires_in: 60 })),
      {},
      { isOnline: () => online.shift() ?? false },
    );
    expect(result).toEqual(failure('expired'));
    expect(sent).toHaveLength(1);
  });

  it('does not follow a redirect', async () => {
    const other = await github(json(CODE));
    const server = await github({ status: 302, headers: { Location: `${other.url}/steal` } });
    const { result } = await start(server);
    expect(result).toEqual(failure('bad-response', 302));
    expect(other.requests).toEqual([]);
  });
});

describe('a reply that cannot be right', () => {
  it.each([
    ['garbage', { body: '<h1>Log in to the Wi-Fi</h1>' }],
    ['a form instead of JSON', { body: `device_code=${DEVICE_CODE}&user_code=${USER_CODE}` }],
    ['no device code', json({ ...CODE, device_code: undefined })],
    ['the device code as the user code', json({ ...CODE, user_code: DEVICE_CODE })],
    [
      'another address',
      json({ ...CODE, verification_uri: 'https://github.example.com/login/device' }),
    ],
    [
      'an address with a query',
      json({ ...CODE, verification_uri: `${CODE.verification_uri}?x=1` }),
    ],
    ['no expiry', json({ ...CODE, expires_in: undefined })],
    ['an endless expiry', json({ ...CODE, expires_in: 1e9 })],
  ])('is refused: %s', async (_name, answer) => {
    const { result, codes } = await start(await github(answer));
    expect(result).toEqual(failure('bad-response', 200));
    expect(codes).toEqual([]);
  });

  it.each(['', 'short', `${GITHUB_TOKEN}\n`, `${GITHUB_TOKEN} x`, 7, null])(
    'is refused when the token is %j',
    async (access_token) => {
      const { result } = await start(await github(json(CODE), json({ access_token })));
      expect(result).toEqual(failure('bad-response', 200));
      expect(keychain.keys.size).toBe(0);
    },
  );
});

describe('a student who cancels', () => {
  const cancelled = failure('cancelled');

  it('before the start sends nothing', async () => {
    const { result, sent } = await start(await github(json(CODE)), { signal: AbortSignal.abort() });
    expect(result).toEqual(cancelled);
    expect(sent).toEqual([]);
  });

  it('while waiting sends no further request', async () => {
    const student = new AbortController();
    const { result, sent } = await start(
      await github(json(CODE), json(TOKEN_REPLY)),
      { signal: student.signal },
      { wait: async () => student.abort() },
    );
    expect(result).toEqual(cancelled);
    expect(sent).toHaveLength(1);
    expect(keychain.keys.size).toBe(0);
  });

  it('stops a poll that got no answer yet', async () => {
    const student = new AbortController();
    const server = await github(json(CODE), () => {
      student.abort();
      return { stall: 'before-headers' };
    });
    const { result } = await start(server, { signal: student.signal });
    expect(result).toEqual(cancelled);
    expect(server.requests).toHaveLength(2);
  });

  it('halfway through the reply with the token saves nothing', async () => {
    const student = new AbortController();
    const server = await github(json(CODE), { ...json(TOKEN_REPLY), stall: 'inside-body' });
    const { environment } = githubHarness(server);
    const send: GithubEnvironment['send'] = async (url, init) => {
      const response = await environment.send(url, init);
      if (url.endsWith('access_token')) student.abort();
      return response;
    };
    const { result } = await start(server, { signal: student.signal }, { send });
    expect(result).toEqual(cancelled);
    expect(keychain.keys.size).toBe(0);
  });
});

describe('the keychain', () => {
  it('reports a keychain that refuses the token', async () => {
    const server = await github(json(CODE), json(TOKEN_REPLY));
    keychain.failNext('locked');
    expect((await start(server)).result).toEqual(failure('keychain'));
    expect(keychain.keys.size).toBe(0);
  });

  it('forgets the token on sign-out, also when there is none', async () => {
    keychain.keys.set('github', GITHUB_TOKEN).set('openai', 'sk-other');
    expect(await signOut()).toEqual({ ok: true });
    expect([...keychain.keys.keys()]).toEqual(['openai']);
    expect(await signOut()).toEqual({ ok: true });
    keychain.failNext('locked');
    expect(await signOut()).toEqual(failure('keychain'));
  });
});
