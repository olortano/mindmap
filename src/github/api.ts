import type { ApiKeySecret } from '../secrets/api-key-secret';
import type { GithubEnvironment } from './environment';
import { contentOf, type GithubReply, requestGithub } from './request';

export interface GithubApi {
  /** What GitHub sent, or the end of the whole run. */
  readonly get: (path: string) => Promise<unknown>;
  /** For requests that go on after some failures. */
  readonly ask: (method: 'GET' | 'POST', path: string, body?: object) => Promise<GithubReply>;
  readonly write: (method: 'POST' | 'PATCH', path: string, body: object) => Promise<unknown>;
}

/** The REST API in the name of the student. Every path starts with a slash. */
export function githubApi(
  token: ApiKeySecret,
  environment: GithubEnvironment,
  signal: AbortSignal | undefined,
): GithubApi {
  const ask = (method: 'GET' | 'POST' | 'PATCH', path: string, body?: object) =>
    requestGithub(
      {
        method,
        url: `https://api.github.com${path}`,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token.revealApiKey()}`,
          'X-GitHub-Api-Version': '2026-03-10',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal,
      },
      environment,
    );
  return {
    ask,
    get: async (path) => contentOf(await ask('GET', path)),
    write: async (method, path, body) => contentOf(await ask(method, path, body)),
  };
}
