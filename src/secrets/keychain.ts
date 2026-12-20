import { type InvokeArgs, invoke } from '@tauri-apps/api/core';
import { ApiKeySecret } from './api-key-secret';

const ERROR_CODES = ['invalid-account', 'invalid-key', 'locked', 'unavailable', 'failed'] as const;

export type KeychainErrorCode = (typeof ERROR_CODES)[number];

export class KeychainError extends Error {
  readonly code: KeychainErrorCode;

  constructor(code: KeychainErrorCode) {
    super(`The OS keychain refused: ${code}`);
    this.name = 'KeychainError';
    this.code = code;
  }
}

/** `account` is what `keyAccountOf` returns. The Rust side refuses any other text. */
export async function getApiKey(account: string): Promise<ApiKeySecret | null> {
  const apiKey = await callKeychain<string | null>('get_api_key', { account });
  return apiKey === null ? null : new ApiKeySecret(apiKey);
}

export async function setApiKey(account: string, secret: ApiKeySecret): Promise<void> {
  await callKeychain('set_api_key', { account, apiKey: secret.revealApiKey() });
}

/** Succeeds when there is no key to delete. */
export async function deleteApiKey(account: string): Promise<void> {
  await callKeychain('delete_api_key', { account });
}

/** Drops the original error, because text from outside this file could hold the key. */
async function callKeychain<T>(command: string, args: InvokeArgs): Promise<T> {
  try {
    return await invoke<T>(`plugin:keychain|${command}`, args);
  } catch (error) {
    throw new KeychainError(ERROR_CODES.find((code) => code === error) ?? 'failed');
  }
}
