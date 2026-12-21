import { fetch } from '@tauri-apps/plugin-http';
import type { GithubEnvironment } from './environment';

/** Goes through Rust, because the sign-in pages of github.com allow no request from a webview. */
export const tauriEnvironment: GithubEnvironment = {
  // The plugin ignores `redirect`, and by default it would follow a redirect.
  send: (url, init) => fetch(url, { ...init, maxRedirections: 0 }),
  isOnline: () => navigator.onLine,
  wait: (ms, signal) =>
    new Promise((resolve) => {
      if (signal?.aborted) return resolve();
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      signal?.addEventListener('abort', finish);
    }),
};
