import { mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, expect, it, vi } from 'vitest';
import { ApiKeySecret } from './api-key-secret';
import { deleteGithubToken, readGithubToken, saveGithubToken } from './github-token';

const TOKEN = 'gho_T3stOnly0Pa1b2c3d4e5f6g7h8i9j0k1l2m3';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('keeps the token in the keychain, under an account of its own', async () => {
  const bridge = vi.fn<(command: string, args: unknown) => unknown>();
  vi.stubGlobal('window', {});
  mockIPC(bridge);

  await saveGithubToken(new ApiKeySecret(TOKEN));
  bridge.mockResolvedValueOnce(TOKEN).mockResolvedValueOnce(null);
  const saved = await readGithubToken();
  expect(saved?.revealApiKey()).toBe(TOKEN);
  expect(`${saved}`).toBe('[REDACTED]');
  expect(await readGithubToken()).toBeNull();
  await deleteGithubToken();

  expect(bridge.mock.calls).toEqual([
    ['plugin:keychain|set_api_key', { account: 'github', apiKey: TOKEN }],
    ['plugin:keychain|get_api_key', { account: 'github' }],
    ['plugin:keychain|get_api_key', { account: 'github' }],
    ['plugin:keychain|delete_api_key', { account: 'github' }],
  ]);
});
