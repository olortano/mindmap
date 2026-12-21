import { mockIPC } from '@tauri-apps/api/mocks';
import { vi } from 'vitest';

export interface MockKeychain {
  /** Keys by account. */
  readonly keys: Map<string, string>;
  /** The next call fails with this code. */
  failNext(code: string): void;
}

/** A keychain in memory instead of the one of the OS. End it with `vi.unstubAllGlobals()`. */
export function mockKeychain(): MockKeychain {
  const keys = new Map<string, string>();
  const failures: string[] = [];
  vi.stubGlobal('window', {});
  mockIPC((command, args) => {
    const { account, apiKey = '' } = args as { account: string; apiKey?: string };
    const failure = failures.shift();
    if (failure !== undefined) throw failure;
    if (command === 'plugin:keychain|get_api_key') return keys.get(account) ?? null;
    if (command === 'plugin:keychain|set_api_key') keys.set(account, apiKey);
    else if (command === 'plugin:keychain|delete_api_key') keys.delete(account);
    else throw new Error(`unexpected command ${command}`);
    return null;
  });
  return { keys, failNext: (code) => failures.push(code) };
}
