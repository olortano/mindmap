import { at } from '../domain/decoding/json';
import { buildContribution } from '../domain/kb-contrib/contribution';
import type { KbDraft } from '../domain/kb-contrib/draft';
import type { Finding } from '../domain/kb-contrib/finding';
import type { KbFile } from '../domain/kb-contrib/kb-file';
import { studySetContribution } from '../domain/kb-intake/check-study-set';
import type { Subject } from '../domain/knowledge/subject';
import type { ApiKeySecret } from '../secrets/api-key-secret';
import { readGithubToken } from '../secrets/github-token';
import { type GithubApi, githubApi } from './api';
import type { GithubEnvironment } from './environment';
import { failed, type GithubFailure, GithubStop, settle } from './failure';
import { describeContribution, describeNewSubject } from './pull-request-text';
import { findPublishedSubject, type PublishedSubject, readFiles, UPSTREAM } from './read-subject';
import { shaIn, textIn } from './reply-fields';
import { contentOf, obstacleTo } from './request';

/** In the order in which they run. The first three change nothing on GitHub. */
export const SUBMIT_STEPS = [
  'account',
  'read-subject',
  'check',
  'fork',
  'branch',
  'commit',
  'pull-request',
] as const;

export type SubmitStep = (typeof SUBMIT_STEPS)[number];

export type SubmitRequest = SubmitOptions & (Additions | NewSubject);

interface Additions {
  readonly subjectId: string;
  /** Only drafts of this subject. */
  readonly drafts: readonly KbDraft[];
}

interface NewSubject {
  /** Flashcards that come along with it stay on this device. */
  readonly newSubject: Subject;
}

interface SubmitOptions {
  /**
   * Epoch milliseconds. Names the branch, so a run with the same value finishes what an earlier one
   * left halfway, instead of opening a second pull request.
   */
  readonly startedAt: number;
  readonly signal?: AbortSignal;
  readonly onStep?: (step: SubmitStep) => void;
}

export type SubmitResult =
  | { readonly ok: true; readonly url: string; readonly number: number }
  | GithubFailure
  | {
      readonly ok: false;
      readonly code: 'invalid';
      readonly status: null;
      readonly findings: readonly Finding[];
    };

/** GitHub fills a new fork in the background, mostly within seconds. */
const FORK_WAITS_MS = [1000, 2000, 4000, 8000, 15_000, 15_000, 15_000];

export function submitContribution(
  request: SubmitRequest,
  environment: GithubEnvironment,
): Promise<SubmitResult> {
  const { startedAt, signal, onStep = () => undefined } = request;
  const isNew = 'newSubject' in request;
  const subjectId = isNew ? request.newSubject.id : request.subjectId;
  return settle(async () => {
    onStep('account');
    const token = await readToken(environment, signal);
    const api = githubApi(token, environment, signal);
    const { login, author } = authorIn(await api.get('/user'));

    onStep('read-subject');
    const published = await findPublishedSubject(api, subjectId);
    const isPublished = published.blobs.length > 0;
    if (!isNew && !isPublished) return failed('unknown-subject');
    // Over the files of now, so the pull request never takes back what others added since.
    const base = isNew ? [] : await readFiles(api, published.blobs);

    onStep('check');
    const contribution = isNew
      ? studySetContribution({ subject: request.newSubject })
      : buildContribution(subjectId, base, request.drafts);
    if (!contribution.ok) {
      return { ok: false, code: 'invalid', status: null, findings: contribution.findings };
    }
    const { files } = contribution;
    if (files.some(({ path, text }) => token.isIn(path) || token.isIn(text))) {
      return failed('secret-in-content');
    }

    const branch = `contrib/${subjectId}-${new Date(startedAt).toISOString().replace(/\D/g, '')}`;
    const head = `${login}:${branch}`;
    // Its branch may hold later commits of the student or of a reviewer.
    const open = await findPullRequest(api, head);
    if (open !== null) return sentAs(open);
    if (isNew && isPublished) return failed('subject-taken');

    onStep('fork');
    const repository = await ensureFork(api, login);

    onStep('branch');
    await ensureBranch(api, repository, branch, published.commit, (ms) =>
      environment.wait(ms, signal),
    );

    const { title, body } = isNew
      ? describeNewSubject(request.newSubject)
      : describeContribution(subjectId, request.drafts);
    onStep('commit');
    await commitFiles(api, repository, branch, published, files, title, author);

    onStep('pull-request');
    return sentAs(await ensurePullRequest(api, head, title, body));
  });
}

function sentAs(url: string): SubmitResult {
  return { ok: true, url, number: Number(url.slice(url.lastIndexOf('/') + 1)) };
}

interface Author {
  readonly name: string;
  readonly email: string;
}

function authorIn(user: unknown): { readonly login: string; readonly author: Author } {
  const login = textIn(user, /^[A-Za-z0-9][A-Za-z0-9_-]{0,38}$/, 'login');
  const id = at(user, 'id');
  if (!Number.isSafeInteger(id) || Number(id) < 1) throw new GithubStop(failed('bad-response'));
  // Without an author, GitHub may publish the private email address of the student.
  return { login, author: { name: login, email: `${id}+${login}@users.noreply.github.com` } };
}

async function readToken(
  environment: GithubEnvironment,
  signal: AbortSignal | undefined,
): Promise<ApiKeySecret> {
  // Comes first, so that the keychain does not ask for access when nothing can be sent.
  const obstacle = obstacleTo(environment, signal);
  if (obstacle !== null) throw new GithubStop(obstacle);
  // The keychain may wait for the student in a dialog that this app cannot close.
  const cancelled = new Promise<never>((_, reject) => {
    signal?.addEventListener('abort', () => reject(new GithubStop(failed('cancelled'))), {
      once: true,
    });
  });
  const token = await Promise.race([readGithubToken(), cancelled]);
  if (token === null) throw new GithubStop(failed('signed-out'));
  return token;
}

async function ensureFork({ write }: GithubApi, login: string): Promise<string> {
  // Nobody can fork their own repository.
  if (login.toLowerCase() === UPSTREAM.owner) return UPSTREAM.repository;
  // GitHub answers with the existing fork when there is one. Its name can differ.
  const fork = await write('POST', `/repos/${UPSTREAM.repository}/forks`, {
    default_branch_only: true,
  });
  const name = textIn(fork, /^[\w-]+\/(?!\.{1,2}$)[\w.-]{1,100}$/, 'full_name');
  if (!name.toLowerCase().startsWith(`${login.toLowerCase()}/`) || at(fork, 'fork') !== true) {
    throw new GithubStop(failed('bad-response'));
  }
  return name;
}

async function ensureBranch(
  { ask }: GithubApi,
  repository: string,
  branch: string,
  commit: string,
  wait: (ms: number) => Promise<void>,
): Promise<void> {
  const git = `/repos/${repository}/git`;
  for (const pause of [...FORK_WAITS_MS, null]) {
    const created = await ask('POST', `${git}/refs`, { ref: `refs/heads/${branch}`, sha: commit });
    // 422 means that the branch exists, or that the fork does not have the commit yet.
    if (created.ok || !isMissing(created, 422)) return void contentOf(created);
    const existing = await ask('GET', `${git}/ref/heads/${branch}`);
    if (existing.ok || !isMissing(existing)) return void contentOf(existing);
    if (pause !== null) await wait(pause);
  }
  throw new GithubStop(failed('fork-not-ready'));
}

/** A fork that GitHub still fills answers with 404 or, while it is empty, with 409. */
function isMissing({ code, status }: GithubFailure, ...others: number[]): boolean {
  return code === 'rejected-request' && status !== null && [404, 409, ...others].includes(status);
}

/** Leaves one commit on the branch, however many runs came before. */
async function commitFiles(
  { write }: GithubApi,
  repository: string,
  branch: string,
  published: PublishedSubject,
  files: readonly KbFile[],
  message: string,
  author: Author,
): Promise<void> {
  const git = `/repos/${repository}/git`;
  const tree = await write('POST', `${git}/trees`, {
    base_tree: published.tree,
    tree: files.map(({ path, text }) => ({ path, mode: '100644', type: 'blob', content: text })),
  });
  const commit = await write('POST', `${git}/commits`, {
    message,
    tree: shaIn(tree, 'sha'),
    parents: [published.commit],
    author,
    committer: author,
  });
  await write('PATCH', `${git}/refs/heads/${branch}`, { sha: shaIn(commit, 'sha'), force: true });
}

async function ensurePullRequest(
  api: GithubApi,
  head: string,
  title: string,
  body: string,
): Promise<string> {
  const path = `/repos/${UPSTREAM.repository}/pulls`;
  const created = await api.ask('POST', path, { title, body, head, base: UPSTREAM.branch });
  if (created.ok) return addressOf(created.content);
  // Also the answer when the pull request exists, because an earlier reply got lost.
  const existing = created.status === 422 ? await findPullRequest(api, head) : null;
  if (existing === null) throw new GithubStop(created);
  return existing;
}

async function findPullRequest({ get }: GithubApi, head: string): Promise<string | null> {
  const query = new URLSearchParams({ state: 'open', base: UPSTREAM.branch, head });
  const found = await get(`/repos/${UPSTREAM.repository}/pulls?${query}`);
  if (!Array.isArray(found)) throw new GithubStop(failed('bad-response'));
  // GitHub ignores a filter that it cannot read and lists every pull request.
  const own = found.find((pullRequest: unknown) => at(pullRequest, 'head', 'label') === head);
  return own === undefined ? null : addressOf(own);
}

function addressOf(pullRequest: unknown): string {
  const address = new RegExp(`^https://github\\.com/${UPSTREAM.repository}/pull/[1-9]\\d{0,8}$`);
  return textIn(pullRequest, address, 'html_url');
}
