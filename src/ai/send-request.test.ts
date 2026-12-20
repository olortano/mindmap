import { afterEach, expect, it, vi } from 'vitest';
import { ApiKeySecret } from '../secrets/api-key-secret';
import { sendAiRequest } from './send-request';

afterEach(() => vi.unstubAllGlobals());

it('sends the unwrapped key in the Authorization header only', async () => {
  const fetchStub = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ ok: true }));
  vi.stubGlobal('fetch', fetchStub);
  const secret = new ApiKeySecret('sk-live-123');

  expect(await sendAiRequest('https://ai.invalid/v1', secret, { secret })).toEqual({ ok: true });

  const request = fetchStub.mock.calls[0]?.[1];
  expect(request?.headers).toMatchObject({ Authorization: 'Bearer sk-live-123' });
  expect(request?.body).toBe('{"secret":"[REDACTED]"}');
});

it('reports a failed request without the key', async () => {
  vi.stubGlobal('fetch', async () => new Response(null, { status: 401 }));
  await expect(
    sendAiRequest('https://ai.invalid/v1', new ApiKeySecret('sk-live-123'), {}),
  ).rejects.toThrow(/^AI provider answered with HTTP 401$/);
});
