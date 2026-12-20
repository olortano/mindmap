import { mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiKeySecret } from './api-key-secret';
import { deleteApiKey, getApiKey, KeychainError, setApiKey } from './keychain';

const API_KEY = 'sk-sentinel-4f9a1c7e';
const ACCOUNT = 'custom:https://llm.example.com:8443';

const bridge = vi.fn<(command: string, args: unknown) => unknown>();

beforeEach(() => {
  vi.stubGlobal('window', {});
  mockIPC(bridge);
});

afterEach(() => {
  vi.unstubAllGlobals();
  bridge.mockReset();
});

const calls = [
  { name: 'getApiKey', call: () => getApiKey(ACCOUNT) },
  { name: 'setApiKey', call: () => setApiKey(ACCOUNT, new ApiKeySecret(API_KEY)) },
  { name: 'deleteApiKey', call: () => deleteApiKey(ACCOUNT) },
];

async function failureOf(call: () => Promise<unknown>, rejection: unknown): Promise<KeychainError> {
  bridge.mockRejectedValueOnce(rejection);
  const error = await call().catch((reason: unknown) => reason);
  if (!(error instanceof KeychainError)) throw new Error('expected a KeychainError');
  return error;
}

it('reads a key as a secret that hides it', async () => {
  bridge.mockResolvedValueOnce(API_KEY);
  const secret = await getApiKey(ACCOUNT);
  expect(bridge.mock.calls).toEqual([['plugin:keychain|get_api_key', { account: ACCOUNT }]]);
  expect(secret?.revealApiKey()).toBe(API_KEY);
  expect(JSON.stringify({ secret })).toBe('{"secret":"[REDACTED]"}');
});

it('reads a missing key as null', async () => {
  bridge.mockResolvedValueOnce(null);
  expect(await getApiKey(ACCOUNT)).toBeNull();
});

it('hands the key itself to the keychain', async () => {
  await setApiKey(ACCOUNT, new ApiKeySecret(API_KEY));
  expect(bridge.mock.calls).toEqual([
    ['plugin:keychain|set_api_key', { account: ACCOUNT, apiKey: API_KEY }],
  ]);
});

it('deletes the key of one account', async () => {
  await deleteApiKey(ACCOUNT);
  expect(bridge.mock.calls).toEqual([['plugin:keychain|delete_api_key', { account: ACCOUNT }]]);
});

it.each(['invalid-account', 'invalid-key', 'locked', 'unavailable', 'failed'])(
  'reports %s as a typed error',
  async (code) => {
    for (const { call } of calls) expect((await failureOf(call, code)).code).toBe(code);
  },
);

it.each(calls)('$name drops the text of an unknown failure', async ({ call }) => {
  const leaks = [
    `invalid args: ${API_KEY}`,
    new Error(API_KEY, { cause: API_KEY }),
    { code: 'locked', apiKey: API_KEY },
    undefined,
  ];
  for (const leak of leaks) {
    const error = await failureOf(call, leak);
    expect(error.code).toBe('failed');
    expect(error.cause).toBeUndefined();
    const printed = [String(error), error.stack, JSON.stringify(error)].join('\n');
    expect(printed).not.toContain(API_KEY);
  }
});
