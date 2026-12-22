import type { Subject } from '../domain/knowledge/subject';
import type { ClientId } from '../github/client-id';
import type { GithubEnvironment } from '../github/environment';
import type { GithubFailureCode } from '../github/failure';
import { type SignInCode, type SignInResult, signIn, signOut } from '../github/sign-in';
import { SUBMIT_STEPS, type SubmitStep, submitContribution } from '../github/submit-contribution';
import { readGithubToken } from '../secrets/github-token';

export type Account = 'checking' | 'signed-out' | 'signed-in' | 'unavailable';

export type DeliveryFailure =
  | Exclude<GithubFailureCode, 'cancelled'>
  /** The set was edited during the sign-in and a gate no longer passes. */
  | 'not-ready'
  | 'unexpected';

export type Delivery =
  | { readonly step: 'idle' }
  /** The student reads that everything becomes public before anything leaves this computer. */
  | { readonly step: 'confirming' }
  | { readonly step: 'asking-for-code' }
  | { readonly step: 'waiting-for-approval'; readonly code: SignInCode }
  | { readonly step: 'sending'; readonly at: SubmitStep }
  | { readonly step: 'sent'; readonly url: string; readonly number: number }
  | { readonly step: 'failed'; readonly code: DeliveryFailure };

/** A set that passed the gates. */
export interface Proposal {
  readonly subject: Subject;
  /** The same version finishes what an interrupted run left halfway, also after a restart. */
  readonly startedAt: number;
}

export interface DeliveryRequest {
  readonly account: Account;
  readonly clientId: ClientId | null;
  /** Read after the sign-in, because the student may keep writing until then. */
  readonly readProposal: () => Proposal | null;
  readonly signal: AbortSignal;
  readonly onDelivery: (delivery: Delivery) => void;
  readonly onAccount: (account: Account) => void;
}

export function isRunning({ step }: Delivery): boolean {
  return step === 'asking-for-code' || step === 'waiting-for-approval' || step === 'sending';
}

/** From the step `commit` on the set reaches GitHub, and an aborted request may still arrive there. */
export function canCancel(delivery: Delivery): boolean {
  if (delivery.step !== 'sending') return delivery.step === 'confirming' || isRunning(delivery);
  return SUBMIT_STEPS.indexOf(delivery.at) < SUBMIT_STEPS.indexOf('commit');
}

export async function readAccount(): Promise<Account> {
  try {
    return (await readGithubToken()) === null ? 'signed-out' : 'signed-in';
  } catch {
    return 'unavailable';
  }
}

export async function disconnect(): Promise<Account> {
  return (await signOut()).ok ? 'signed-out' : 'unavailable';
}

export async function proposeOnGithub(
  request: DeliveryRequest,
  environment: GithubEnvironment,
): Promise<void> {
  const { account, clientId, readProposal, signal, onDelivery, onAccount } = request;
  const fail = (code: GithubFailureCode | DeliveryFailure) =>
    onDelivery(code === 'cancelled' ? { step: 'idle' } : { step: 'failed', code });

  async function connect(): Promise<SignInResult> {
    onDelivery({ step: 'asking-for-code' });
    const onCode = (code: SignInCode) => onDelivery({ step: 'waiting-for-approval', code });
    const result = await signIn({ clientId, signal, onCode }, environment);
    if (result.ok) onAccount('signed-in');
    return result;
  }

  let isConnected = account !== 'signed-out';
  for (;;) {
    if (!isConnected) {
      const connected = await connect();
      if (!connected.ok) return fail(connected.code);
    }
    const proposal = readProposal();
    if (proposal === null) return fail('not-ready');
    const result = await submitContribution(
      {
        newSubject: proposal.subject,
        startedAt: proposal.startedAt,
        signal,
        onStep: (at) => onDelivery({ step: 'sending', at }),
      },
      environment,
    );
    if (result.ok) {
      onAccount('signed-in');
      return onDelivery({ step: 'sent', url: result.url, number: result.number });
    }
    // The keychain had not answered yet when the student pressed the button.
    if (result.code === 'signed-out' && isConnected) {
      isConnected = false;
      continue;
    }
    if (result.code === 'rejected-token') onAccount(await disconnect());
    return fail(result.code === 'invalid' ? 'not-ready' : result.code);
  }
}
