import { fetch } from '@tauri-apps/plugin-http';
import { afterEach, expect, it, vi } from 'vitest';
import { tauriEnvironment } from './tauri-environment';

vi.mock('@tauri-apps/plugin-http', () => ({ fetch: vi.fn(async () => new Response('{}')) }));

afterEach(() => {
  vi.useRealTimers();
});

it('tells the HTTP client of Rust to follow no redirect', async () => {
  const init: RequestInit = { method: 'POST', redirect: 'error' };
  await tauriEnvironment.send('https://api.github.com/user', init);
  expect(vi.mocked(fetch).mock.calls).toEqual([
    ['https://api.github.com/user', { method: 'POST', redirect: 'error', maxRedirections: 0 }],
  ]);
  expect(init).toEqual({ method: 'POST', redirect: 'error' });
});

it('waits for the given time, or until the student cancels', async () => {
  vi.useFakeTimers();
  const student = new AbortController();
  const settled = vi.fn();
  const waits = [
    tauriEnvironment.wait(5000).then(() => settled('whole')),
    tauriEnvironment.wait(5000, student.signal).then(() => settled('cancelled')),
    tauriEnvironment.wait(5000, AbortSignal.abort()).then(() => settled('never began')),
  ];
  await vi.advanceTimersByTimeAsync(4999);
  expect(settled.mock.calls).toEqual([['never began']]);
  student.abort();
  await vi.advanceTimersByTimeAsync(0);
  expect(settled.mock.calls).toEqual([['never began'], ['cancelled']]);
  await vi.advanceTimersByTimeAsync(1);
  await Promise.all(waits);
  expect(settled).toHaveBeenLastCalledWith('whole');
  expect(vi.getTimerCount()).toBe(0);
});
