import { createHash } from 'node:crypto';
import {
  type MockAiServer,
  type MockAnswer,
  mockAiServer,
  type ReceivedRequest,
} from './mock-ai-server';

export const UPSTREAM = 'olortano/mindmap-kb';

type Files = Readonly<Record<string, string>>;

interface Commit {
  readonly tree: string;
  readonly parents: readonly string[];
  readonly message: string;
}

interface Repository {
  readonly fullName: string;
  readonly refs: Map<string, string>;
  /** How many more requests find it still empty. */
  emptyFor: number;
}

export interface FakePullRequest {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly head: string;
  readonly base: string;
  state: 'open' | 'closed';
}

export interface FakeGithubOptions {
  /** The files of the main branch. */
  readonly files: Files;
  readonly login?: string;
  readonly token: string;
  /** The name that a new fork gets. */
  readonly forkName?: string;
  /** How many git requests a new fork answers with an error. */
  readonly forkEmptyFor?: number;
  /** Repeats what the request held, the token included, in the headers and the body of replies. */
  readonly isEchoing?: boolean;
}

/**
 * GitHub in memory, as strict as the real one about references: an unknown object, a second branch
 * or a second pull request with the same name is refused.
 */
export class FakeGithub {
  readonly #blobs = new Map<string, string>();
  readonly #trees = new Map<string, Files>();
  readonly #commits = new Map<string, Commit>();
  readonly #repositories = new Map<string, Repository>();
  readonly #options: FakeGithubOptions;
  readonly pullRequests: FakePullRequest[] = [];
  /** Answers instead of GitHub when it returns something. */
  intercept: (request: ReceivedRequest) => MockAnswer | undefined = () => undefined;

  constructor(options: FakeGithubOptions) {
    this.#options = options;
    this.#repositories.set(UPSTREAM, { fullName: UPSTREAM, refs: new Map(), emptyFor: 0 });
    this.commitUpstream(options.files);
  }

  /** What another contributor or the owner merges into the main branch. */
  commitUpstream(files: Files): void {
    const { refs } = this.#repository(UPSTREAM);
    const parent = refs.get('main');
    const parents = parent === undefined ? [] : [parent];
    refs.set('main', this.#addCommit({ tree: this.#addTree(files), parents, message: 'Merge' }));
  }

  addFork(fullName: string): void {
    const main = this.#repository(UPSTREAM).refs.get('main') ?? '';
    const emptyFor = this.#options.forkEmptyFor ?? 0;
    this.#repositories.set(fullName, { fullName, refs: new Map([['main', main]]), emptyFor });
  }

  forks(): string[] {
    return [...this.#repositories.keys()].filter((name) => name !== UPSTREAM);
  }

  branches(fullName: string): string[] {
    return [...this.#repository(fullName).refs.keys()];
  }

  /** The commits of a branch that are not on the main branch, with what each one changed. */
  newCommits(fullName: string, branch: string) {
    const published = this.#history(this.#repository(UPSTREAM).refs.get('main') ?? '');
    return this.#history(this.#repository(fullName).refs.get(branch) ?? '')
      .filter((sha) => !published.includes(sha))
      .map((sha) => {
        const { tree, parents, message } = this.#commit(sha);
        const before = this.#files(this.#commit(parents[0] ?? '').tree);
        const after = this.#files(tree);
        const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])];
        const changed = paths.filter((path) => before[path] !== after[path]);
        return {
          message,
          parents,
          files: Object.fromEntries(changed.map((path) => [path, after[path]])),
        };
      });
  }

  /** Everything that a visitor of GitHub could read. */
  everything(): string {
    const { pullRequests } = this;
    const maps = [this.#blobs, this.#trees, this.#commits].map((map) => [...map]);
    const refs = [...this.#repositories].map(([name, { refs }]) => [name, [...refs]]);
    return JSON.stringify([maps, refs, pullRequests]);
  }

  serve(): Promise<MockAiServer> {
    return mockAiServer((request) => {
      const intercepted = this.intercept(request);
      if (intercepted !== undefined) return intercepted;
      const [status, reply] = this.#answer(request);
      if (this.#options.isEchoing !== true) return { status, body: JSON.stringify(reply) };
      const echo = String(request.headers.authorization);
      const isList = Array.isArray(reply);
      return {
        status,
        headers: { 'X-Echo': echo },
        body: JSON.stringify(isList ? [...reply, { echo }] : { ...reply, echo, message: echo }),
      };
    });
  }

  #answer({ method, url, headers, body }: ReceivedRequest): [number, object] {
    if (headers.authorization !== `Bearer ${this.#options.token}`) {
      return [401, { message: 'Bad credentials' }];
    }
    const { pathname, searchParams } = new URL(url, 'https://api.github.com');
    const login = this.#options.login ?? 'student';
    if (pathname === '/user') return [200, { login, id: 1 }];

    const [, owner, name, ...rest] = /^\/repos\/([^/]+)\/([^/]+)\/(.+)$/.exec(pathname) ?? [];
    const repository = this.#repositories.get(`${owner}/${name}`);
    const path = rest[0] ?? '';
    if (repository === undefined) return NOT_FOUND;
    const sent = body === '' ? {} : JSON.parse(body);
    if (method === 'POST' && path === 'forks') return this.#fork(repository, login);
    if (path === 'pulls') {
      if (repository.fullName !== UPSTREAM) return NOT_FOUND;
      return method === 'POST' ? this.#propose(sent) : [200, this.#open(searchParams)];
    }
    if (!path.startsWith('git/')) return NOT_FOUND;
    if (repository.emptyFor > 0) {
      repository.emptyFor -= 1;
      return repository.emptyFor % 2 === 0
        ? [409, { message: 'Git Repository is empty.' }]
        : NOT_FOUND;
    }
    return method === 'GET'
      ? this.#read(repository, path.slice(4), searchParams)
      : this.#write(repository, method, path.slice(4), sent);
  }

  #fork(source: Repository, login: string): [number, object] {
    const [owner] = source.fullName.split('/');
    if (login === owner) return invalid('You cannot fork your own repository');
    const existing = this.forks().find((name) => name.startsWith(`${login}/`));
    const fullName = existing ?? `${login}/${this.#options.forkName ?? 'mindmap-kb'}`;
    if (existing === undefined) this.addFork(fullName);
    return [202, { full_name: fullName, fork: true, owner: { login }, default_branch: 'main' }];
  }

  #read({ refs }: Repository, path: string, query: URLSearchParams): [number, object] {
    const [, kind, name = ''] = /^(ref\/heads|commits|trees|blobs)\/(.+)$/.exec(path) ?? [];
    if (kind === 'ref/heads') {
      const sha = refs.get(name);
      return sha === undefined ? NOT_FOUND : [200, referenceTo(name, sha)];
    }
    const commit = this.#commits.get(name);
    if (kind === 'commits' && commit) return [200, { sha: name, tree: { sha: commit.tree } }];
    const files = this.#trees.get(name);
    if (kind === 'trees' && files) {
      const isRecursive = query.has('recursive');
      return [200, { sha: name, truncated: false, tree: isRecursive ? this.#entries(files) : [] }];
    }
    const text = this.#blobs.get(name);
    if (kind === 'blobs' && text !== undefined) {
      // GitHub breaks base64 into lines.
      const content = Buffer.from(text).toString('base64').replace(/.{60}/g, '$&\n');
      return [200, { sha: name, encoding: 'base64', size: Buffer.byteLength(text), content }];
    }
    return NOT_FOUND;
  }

  #write(
    { refs }: Repository,
    method: string,
    path: string,
    sent: Record<string, unknown>,
  ): [number, object] {
    if (method === 'POST' && path === 'trees') {
      const base = this.#trees.get(String(sent.base_tree));
      if (base === undefined) return invalid('base_tree is not a valid tree oid');
      const files = { ...this.#filesOf(base) };
      for (const { path: file, mode, type, content } of sent.tree as Record<string, string>[]) {
        if (mode !== '100644' || type !== 'blob' || !file || content === undefined) {
          return invalid('Invalid tree info');
        }
        files[file] = content;
      }
      return [201, { sha: this.#addTree(files), truncated: false }];
    }
    if (method === 'POST' && path === 'commits') {
      const { tree, parents, message } = sent as unknown as Commit;
      if (!this.#trees.has(tree) || !parents.every((parent) => this.#commits.has(parent))) {
        return invalid('Tree SHA or parent does not exist');
      }
      return [201, { sha: this.#addCommit({ tree, parents, message }), tree: { sha: tree } }];
    }
    const sha = String(sent.sha);
    if (method === 'POST' && path === 'refs') {
      const branch = /^refs\/heads\/(.+)$/.exec(String(sent.ref))?.[1];
      if (branch === undefined) return invalid('Reference name is not valid');
      if (!this.#commits.has(sha)) return invalid('Object does not exist');
      if (refs.has(branch)) return invalid('Reference already exists');
      refs.set(branch, sha);
      return [201, referenceTo(branch, sha)];
    }
    const branch = /^refs\/heads\/(.+)$/.exec(path)?.[1] ?? '';
    if (method !== 'PATCH' || !refs.has(branch)) return invalid('Reference does not exist');
    if (!this.#commits.has(sha)) return invalid('Object does not exist');
    if (sent.force !== true && !this.#history(sha).includes(refs.get(branch) ?? '')) {
      return invalid('Update is not a fast forward');
    }
    refs.set(branch, sha);
    return [200, referenceTo(branch, sha)];
  }

  #open(query: URLSearchParams): object[] {
    return this.pullRequests
      .filter(({ state, head, base }) => {
        const wanted = query.get('head') ?? head;
        return state === 'open' && wanted === head && query.get('base') === base;
      })
      .map(describe);
  }

  #propose(sent: Record<string, unknown>): [number, object] {
    const { title, body, head, base } = sent as Record<string, string>;
    if (!title || !body || !head || base !== 'main') return invalid('Validation Failed');
    const [owner, branch = ''] = head.split(':');
    const names = [...this.#repositories.keys()].filter((name) => name.startsWith(`${owner}/`));
    const sha = names.map((name) => this.#repository(name).refs.get(branch)).find(Boolean);
    if (sha === undefined) return invalid('head is invalid');
    if (this.#history(this.#repository(UPSTREAM).refs.get(base) ?? '').includes(sha)) {
      return invalid(`No commits between ${base} and ${head}`);
    }
    if (this.pullRequests.some((other) => other.head === head && other.state === 'open')) {
      return invalid(`A pull request already exists for ${head}.`);
    }
    const number = this.pullRequests.length + 3;
    const pullRequest: FakePullRequest = { number, title, body, head, base, state: 'open' };
    this.pullRequests.push(pullRequest);
    return [201, describe(pullRequest)];
  }

  #entries(files: Files): object[] {
    const folders = new Set(
      Object.keys(files).flatMap((path) =>
        path
          .split('/')
          .slice(0, -1)
          .map((_, depth, parts) => parts.slice(0, depth + 1).join('/')),
      ),
    );
    return [
      ...[...folders].map((path) => ({ path, mode: '040000', type: 'tree', sha: shaOf(path) })),
      ...Object.entries(files).map(([path, sha]) => ({ path, mode: '100644', type: 'blob', sha })),
    ];
  }

  #addTree(files: Files): string {
    const blobs = Object.entries(files).map(([path, text]) => {
      const sha = shaOf(text);
      this.#blobs.set(sha, text);
      return [path, sha] as const;
    });
    const tree = Object.fromEntries(blobs.sort(([a], [b]) => (a < b ? -1 : 1)));
    const sha = shaOf(JSON.stringify(tree));
    this.#trees.set(sha, tree);
    return sha;
  }

  #addCommit(commit: Commit): string {
    // Two equal commits differ by their time on GitHub, so a rerun makes a new one.
    const sha = shaOf(JSON.stringify([commit, this.#commits.size]));
    this.#commits.set(sha, commit);
    return sha;
  }

  /** Only first parents: nothing here makes a merge commit. */
  #history(sha: string): string[] {
    const parent = this.#commit(sha).parents[0];
    return parent === undefined ? [sha] : [sha, ...this.#history(parent)];
  }

  #commit(sha: string): Commit {
    const commit = this.#commits.get(sha);
    if (commit === undefined) throw new Error(`no commit ${sha}`);
    return commit;
  }

  #files(tree: string): Files {
    return this.#filesOf(this.#trees.get(tree) ?? {});
  }

  #filesOf(tree: Files): Files {
    return Object.fromEntries(
      Object.entries(tree).map(([path, sha]) => [path, this.#blobs.get(sha) ?? '']),
    );
  }

  #repository(fullName: string): Repository {
    const repository = this.#repositories.get(fullName);
    if (repository === undefined) throw new Error(`no repository ${fullName}`);
    return repository;
  }
}

const NOT_FOUND: [number, object] = [404, { message: 'Not Found' }];

function invalid(message: string): [number, object] {
  return [422, { message }];
}

function referenceTo(branch: string, sha: string): object {
  return { ref: `refs/heads/${branch}`, object: { type: 'commit', sha } };
}

function describe({ number, title, body, head, base, state }: FakePullRequest): object {
  const url = `https://github.com/${UPSTREAM}/pull/${number}`;
  return { number, title, body, state, html_url: url, head: { label: head }, base: { ref: base } };
}

function shaOf(text: string): string {
  return createHash('sha1').update(text).digest('hex');
}
