import type { ApiKeySecret } from '../secrets/api-key-secret';

/**
 * Posts JSON to an AI provider. The CSP in src-tauri/tauri.conf.json blocks every remote host until
 * a provider is added to `connect-src`.
 */
export async function sendAiRequest(
  endpoint: string,
  secret: ApiKeySecret,
  body: unknown,
): Promise<unknown> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret.revealApiKey()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`AI provider answered with HTTP ${response.status}`);
  }
  return response.json();
}
