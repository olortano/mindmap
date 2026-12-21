import type { ApiKeySecret } from './api-key-secret';
import { deleteApiKey, getApiKey, setApiKey } from './keychain';

/** The Rust side accepts this account next to the ones of the AI providers. */
const ACCOUNT = 'github';

export function readGithubToken(): Promise<ApiKeySecret | null> {
  return getApiKey(ACCOUNT);
}

export function saveGithubToken(token: ApiKeySecret): Promise<void> {
  return setApiKey(ACCOUNT, token);
}

/** Succeeds when there is no token to delete. */
export function deleteGithubToken(): Promise<void> {
  return deleteApiKey(ACCOUNT);
}
