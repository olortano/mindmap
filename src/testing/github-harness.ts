import { inspect } from 'node:util';
import { vi } from 'vitest';
import type { GithubEnvironment } from '../github/environment';
import { divertTo, type MockAiServer } from './mock-ai-server';

export const GITHUB_TOKEN = 'gho_T3stOnly0Pa1b2c3d4e5f6g7h8i9j0k1l2m3';

export interface GithubHarness {
  readonly environment: GithubEnvironment;
  /** Method and address of every request, before it is diverted. */
  readonly sent: string[];
  readonly inits: RequestInit[];
  /** The milliseconds of every wait. None of them takes real time. */
  readonly waits: number[];
}

/** Sends to `server` what would leave for GitHub. */
export function githubHarness(
  server: MockAiServer,
  changes: Partial<GithubEnvironment> = {},
): GithubHarness {
  const sent: string[] = [];
  const inits: RequestInit[] = [];
  const waits: number[] = [];
  const { send = divertTo(server), ...others } = changes;
  const environment: GithubEnvironment = {
    send: (url, init) => {
      sent.push(`${init.method} ${url}`);
      inits.push(init);
      return send(url, init);
    },
    isOnline: () => true,
    wait: async (ms) => {
      waits.push(ms);
    },
    ...others,
  };
  return { environment, sent, inits, waits };
}

/** Everything that goes to the console from now on. End it with `vi.restoreAllMocks()`. */
export function recordConsole(): string[] {
  const printed: string[] = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    vi.spyOn(console, method).mockImplementation((...values) => {
      printed.push(inspect(values, { depth: null, maxStringLength: null, maxArrayLength: null }));
    });
  }
  return printed;
}

/** The pieces of 8 characters of `secret` that are in the text. */
export function piecesIn(text: string, secret: string): string[] {
  const starts = Array.from({ length: secret.length - 7 }, (_, start) => start);
  return starts
    .map((start) => secret.slice(start, start + 8))
    .filter((piece) => text.includes(piece));
}
