import { invoke } from '@tauri-apps/api/core';
import { ApiKeySecret } from './api-key-secret';

export async function readApiKey(provider: string): Promise<ApiKeySecret | null> {
  const apiKey = await invoke<string | null>('plugin:keychain|read_api_key', { provider });
  return apiKey === null ? null : new ApiKeySecret(apiKey);
}

export async function saveApiKey(provider: string, secret: ApiKeySecret): Promise<void> {
  await invoke('plugin:keychain|save_api_key', { provider, apiKey: secret.revealApiKey() });
}

export async function deleteApiKey(provider: string): Promise<void> {
  await invoke('plugin:keychain|delete_api_key', { provider });
}
