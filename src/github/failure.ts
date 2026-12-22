import { KeychainError } from '../secrets/keychain';

export type GithubFailureCode =
  | 'offline'
  | 'unreachable'
  | 'timeout'
  | 'cancelled'
  | 'keychain'
  | 'not-configured'
  | 'denied'
  | 'expired'
  | 'signed-out'
  | 'rejected-token'
  | 'rate-limited'
  | 'rejected-request'
  | 'github-error'
  | 'bad-response'
  | 'fork-not-ready'
  /** The student has to press "Sync fork" on GitHub: the token may not add newer workflow files. */
  | 'fork-outdated'
  | 'unknown-subject'
  /** mindmap-kb already has a subject with the id of the new one. */
  | 'subject-taken'
  | 'secret-in-content';

/** Holds no text from GitHub, because a reply can repeat the token. */
export interface GithubFailure {
  readonly ok: false;
  readonly code: GithubFailureCode;
  readonly status: number | null;
}

export function failed(code: GithubFailureCode, status: number | null = null): GithubFailure {
  return { ok: false, code, status };
}

export class GithubStop extends Error {
  readonly failure: GithubFailure;

  constructor(failure: GithubFailure) {
    super(failure.code);
    this.name = 'GithubStop';
    this.failure = failure;
  }
}

export async function settle<T>(run: () => Promise<T>): Promise<T | GithubFailure> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof GithubStop) return error.failure;
    if (error instanceof KeychainError) return failed('keychain');
    throw error;
  }
}
