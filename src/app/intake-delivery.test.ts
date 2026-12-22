import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { githubClientId } from '../github/client-id';
import type { GithubEnvironment } from '../github/environment';
import { SUBMIT_STEPS } from '../github/submit-contribution';
import { FakeGithub } from '../testing/fake-github';
import { GITHUB_TOKEN, githubHarness, piecesIn } from '../testing/github-harness';
import { starterFiles } from '../testing/kb-defects';
import type { MockAiServer } from '../testing/mock-ai-server';
import { type MockKeychain, mockKeychain } from '../testing/mock-keychain';
import { finishedSet } from '../testing/sample-intake-draft';
import { appealReply } from '../testing/sample-study-set';
import {
  type Account,
  canCancel,
  type Delivery,
  type DeliveryRequest,
  disconnect,
  proposeOnGithub,
  readAccount,
} from './intake-delivery';

const startedAt = 1_767_225_600_000;
const set = finishedSet(appealReply);

let keychain: MockKeychain;
let github: FakeGithub;
let server: MockAiServer;
let approval: object;

beforeEach(async () => {
  keychain = mockKeychain();
  approval = { access_token: GITHUB_TOKEN, token_type: 'bearer' };
  const files = Object.fromEntries(starterFiles.map(({ path, text }) => [path, text]));
  github = new FakeGithub({ files, token: GITHUB_TOKEN });
  github.intercept = ({ url }) => {
    if (url === '/login/oauth/access_token') return { body: JSON.stringify(approval) };
    if (url !== '/login/device/code') return undefined;
    return {
      body: JSON.stringify({
        device_code: 'd3v1ceT3stOnly9f8e7d6c5b4a39281706f5e4d3',
        user_code: 'WDJB-MJHT',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      }),
    };
  };
  server = await github.serve();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await server.close();
});

async function propose(
  changes: Partial<DeliveryRequest> = {},
  environment: Partial<GithubEnvironment> = {},
) {
  const deliveries: Delivery[] = [];
  const accounts: Account[] = [];
  await proposeOnGithub(
    {
      account: await readAccount(),
      clientId: githubClientId('Ov23liT3stOnlyClient'),
      readProposal: () => ({ subject: set.subject, startedAt }),
      signal: new AbortController().signal,
      onDelivery: (delivery) => deliveries.push(delivery),
      onAccount: (account) => accounts.push(account),
      ...changes,
    },
    githubHarness(server, environment).environment,
  );
  return { deliveries, accounts, last: deliveries.at(-1) };
}

it('signs in once, opens a pull request and shows its address', async () => {
  const { deliveries, accounts, last } = await propose();
  expect(deliveries.map(({ step }) => step).slice(0, 3)).toEqual([
    'asking-for-code',
    'waiting-for-approval',
    'sending',
  ]);
  expect(deliveries[1]).toMatchObject({ code: { userCode: 'WDJB-MJHT' } });
  expect(last).toMatchObject({ step: 'sent', url: expect.stringContaining('/pull/') });
  expect(accounts).toContain('signed-in');
  expect(piecesIn(JSON.stringify(deliveries), GITHUB_TOKEN)).toEqual([]);

  const again = await propose();
  expect(again.deliveries.map(({ step }) => step)).not.toContain('asking-for-code');
  expect(again.last).toEqual(last);
  expect(github.pullRequests).toHaveLength(1);

  expect(await disconnect()).toBe('signed-out');
  expect([...keychain.keys]).toEqual([]);
});

it('keeps the flashcards on this computer', async () => {
  await propose();
  const question = set.flashcards[0]?.question.pl ?? '';
  expect(github.everything()).toContain(set.subject.title.pl);
  expect(github.everything()).not.toContain(question);
});

it('signs in when the keychain had not answered before the click', async () => {
  const { deliveries, last } = await propose({ account: 'checking' });
  expect(deliveries.map(({ step }) => step)).toContain('waiting-for-approval');
  expect(last).toMatchObject({ step: 'sent' });
});

it('sends nothing when the set no longer passes after the sign-in', async () => {
  const { last } = await propose({ readProposal: () => null });
  expect(last).toEqual({ step: 'failed', code: 'not-ready' });
  expect(github.pullRequests).toEqual([]);
  expect(github.forks()).toEqual([]);
});

it('keeps nothing when the student declines or cancels', async () => {
  approval = { error: 'access_denied' };
  expect((await propose()).last).toEqual({ step: 'failed', code: 'denied' });
  expect((await propose({ signal: AbortSignal.abort() })).last).toEqual({ step: 'idle' });
  expect([...keychain.keys]).toEqual([]);
});

it('can be cancelled only until the set starts to reach GitHub', async () => {
  const cancellable = SUBMIT_STEPS.filter((at) => canCancel({ step: 'sending', at }));
  expect(cancellable).toEqual(['account', 'read-subject', 'check', 'fork', 'branch']);
  expect(canCancel({ step: 'confirming' })).toBe(true);
  expect(canCancel({ step: 'asking-for-code' })).toBe(true);
  expect(canCancel({ step: 'sent', url: 'https://a', number: 1 })).toBe(false);

  const student = new AbortController();
  await propose({
    signal: student.signal,
    onDelivery: (delivery) => {
      if (delivery.step === 'sending' && delivery.at === cancellable.at(-1)) student.abort();
    },
  });
  expect(github.everything()).not.toContain(set.subject.title.pl);
  expect(github.pullRequests).toEqual([]);
});

it('forgets a token that GitHub no longer accepts', async () => {
  keychain.keys.set('github', 'gho_R3vokedT3stOnly0000000000000000000000');
  const { accounts, last } = await propose();
  expect(last).toEqual({ step: 'failed', code: 'rejected-token' });
  expect(accounts).toEqual(['signed-out']);
  expect([...keychain.keys]).toEqual([]);
});

it('ends with a message when there is no connection or no keychain', async () => {
  expect((await propose({}, { isOnline: () => false })).last).toEqual({
    step: 'failed',
    code: 'offline',
  });
  keychain.failNext('locked');
  expect(await readAccount()).toBe('unavailable');
  keychain.failNext('locked');
  expect(await disconnect()).toBe('unavailable');
});
