/** What src/github/ needs from the outside, so that tests need no internet and no real time. */
export interface GithubEnvironment {
  /** Like `fetch`, but hands a redirect back instead of following it. */
  readonly send: (url: string, init: RequestInit) => Promise<Response>;
  readonly isOnline: () => boolean;
  /** Ends early, without an error, when the signal aborts. */
  readonly wait: (ms: number, signal?: AbortSignal) => Promise<void>;
}
