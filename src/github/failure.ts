import { KeychainError } from '../secrets/keychain';

export type GithubFailureCode =
  | 'offline'
  | 'unreachable'
  | 'timeout'
  | 'cancelled'
  | 'keychain'
  /** The app was built without a working OAuth client ID. */
  | 'not-configured'
  | 'denied'
  | 'expired'
  | 'signed-out'
  /** The token was revoked or has expired: the student has to sign in again. */
  | 'rejected-token'
  | 'rate-limited'
  | 'rejected-request'
  | 'github-error'
  | 'bad-response'
  | 'fork-not-ready'
  /** The student has to press "Sync fork" on GitHub: the token may not add newer workflow files. */
  | 'fork-outdated'
  | 'unknown-subject'
  | 'secret-in-content';

/** Holds no text from GitHub, because a reply can repeat the token. */
export interface GithubFailure {
  readonly ok: false;
  readonly code: GithubFailureCode;
  /** The HTTP status that explains the failure, or null. */
  readonly status: number | null;
}

export function failed(code: GithubFailureCode, status: number | null = null): GithubFailure {
  return { ok: false, code, status };
}

/** Ends a run from any depth. `settle` turns it back into a result. */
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
