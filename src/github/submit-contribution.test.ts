import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KbDraft } from '../domain/kb-contrib/draft';
import { FakeGithub, type FakeGithubOptions, UPSTREAM } from '../testing/fake-github';
import {
  GITHUB_TOKEN,
  type GithubHarness,
  githubHarness,
  piecesIn,
  recordConsole,
} from '../testing/github-harness';
import type { MockAiServer, MockAnswer, ReceivedRequest } from '../testing/mock-ai-server';
import { type MockKeychain, mockKeychain } from '../testing/mock-keychain';
import { sampleDrafts } from '../testing/sample-drafts';
import { finishedSet } from '../testing/sample-intake-draft';
import { appealReply } from '../testing/sample-study-set';
import type { GithubEnvironment } from './environment';
import {
  SUBMIT_STEPS,
  type SubmitRequest,
  type SubmitResult,
  type SubmitStep,
  submitContribution,
} from './submit-contribution';

const STARTED_AT = Date.parse('2026-12-21T20:15:30.123Z');
const BRANCH = 'contrib/statistics-20261221201530123';
const NEW_FILES = [
  'subjects/statistics/exercises/stratum-sample-size.json',
  'subjects/statistics/glossary.json',
  'subjects/statistics/subject.json',
  'subjects/statistics/topics/sampling-methods.json',
];

const starter = import.meta.glob<string>('../kb/starter/**/*.json', {
  eager: true,
  query: '?raw',
  import: 'default',
});
const PUBLISHED: Readonly<Record<string, string>> = {
  'README.md': '# mindmap-kb\n',
  '.github/workflows/kb-ci.yml': 'name: kb-ci\n',
  ...Object.fromEntries(
    Object.entries(starter).map(([path, text]) => [
      path.replace('../kb/starter/', 'subjects/'),
      text,
    ]),
  ),
};

const servers: MockAiServer[] = [];
let keychain: MockKeychain;
let printed: string[];

beforeEach(() => {
  keychain = mockKeychain();
  keychain.keys.set('github', GITHUB_TOKEN);
  printed = recordConsole();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function fakeGithub(options: Partial<FakeGithubOptions> = {}) {
  const github = new FakeGithub({ files: PUBLISHED, token: GITHUB_TOKEN, ...options });
  const server = await github.serve();
  servers.push(server);
  return { github, server };
}

interface Outcome extends GithubHarness {
  readonly result: SubmitResult;
  readonly steps: readonly SubmitStep[];
}

type Additions = Extract<SubmitRequest, { readonly drafts: unknown }>;

const submit = (
  server: MockAiServer,
  request: Partial<Additions> = {},
  changes: Partial<GithubEnvironment> = {},
) =>
  send(
    server,
    { subjectId: 'statistics', drafts: sampleDrafts, startedAt: STARTED_AT, ...request },
    changes,
  );

async function send(
  server: MockAiServer,
  request: SubmitRequest,
  changes: Partial<GithubEnvironment> = {},
): Promise<Outcome> {
  const harness = githubHarness(server, changes);
  const steps: SubmitStep[] = [];
  const result = await submitContribution(
    {
      ...request,
      onStep: (step) => {
        steps.push(step);
        request.onStep?.(step);
      },
    },
    harness.environment,
  );
  expect(piecesIn(JSON.stringify([result, harness.sent]), GITHUB_TOKEN)).toEqual([]);
  expect(printed).toEqual([]);
  return { ...harness, result, steps };
}

const failure = (code: string, status: number | null = null) => ({ ok: false, code, status });
const pullRequest = (number: number) => ({
  ok: true,
  number,
  url: `https://github.com/${UPSTREAM}/pull/${number}`,
});
const isWrite = (line: string) => !line.startsWith('GET ');

function expectOneContribution(github: FakeGithub, fork = 'student/mindmap-kb') {
  const branches = github.branches(fork).filter((name) => name !== 'main');
  expect(branches).toEqual([BRANCH]);
  const commits = github.newCommits(fork, BRANCH);
  expect(commits).toHaveLength(1);
  expect(Object.keys(commits[0]?.files ?? {}).sort()).toEqual(NEW_FILES);
  const head = `${fork.split('/')[0]}:${BRANCH}`;
  expect(github.pullRequests.map((sent) => [sent.head, sent.base, sent.state])).toEqual([
    [head, 'main', 'open'],
  ]);
  return commits[0]?.files ?? {};
}

const parsed = (files: Readonly<Record<string, string | undefined>>, path: string) =>
  JSON.parse(files[path] ?? 'null');

describe('a contribution', () => {
  it('becomes one commit in a new fork and one pull request', async () => {
    const { github, server } = await fakeGithub();
    const { result, steps, inits } = await submit(server);

    expect(result).toEqual(pullRequest(3));
    expect(steps).toEqual(SUBMIT_STEPS);
    expect(github.forks()).toEqual(['student/mindmap-kb']);
    const files = expectOneContribution(github);
    expect(parsed(files, 'subjects/statistics/subject.json').mindMap.nodes.at(-1)).toEqual({
      id: 'sampling-methods',
      label: { pl: 'Metody doboru próby', en: 'Sampling methods' },
      parentId: 'statistics-root',
      topicId: 'sampling-methods',
    });
    expect(parsed(files, 'subjects/statistics/glossary.json').terms.at(-1).id).toBe(
      'stratified-sampling',
    );

    expect(github.newCommits('student/mindmap-kb', BRANCH)[0]?.message).toBe(
      'feat(kb): add 1 topic, 1 glossary term and 1 exercise to statistics',
    );
    expect(github.pullRequests[0]).toMatchObject({
      title: 'feat(kb): add 1 topic, 1 glossary term and 1 exercise to statistics',
      body: [
        'Adds 1 topic, 1 glossary term and 1 exercise to `statistics`.',
        '- topic `sampling-methods`\n- glossary term `stratified-sampling`\n- exercise `stratum-sample-size`',
        'Sent from the mindmap app. All four gates passed there before sending: schema and references, formulas, personal data, text only.',
        'The content is contributed under CC-BY-SA-4.0, the license of this knowledge base.',
      ].join('\n\n'),
    });

    for (const init of inits) {
      expect(init).toMatchObject({ redirect: 'error', credentials: 'omit', cache: 'no-store' });
    }
    for (const { url, headers, body } of server.requests) {
      expect(headers).toMatchObject({
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2026-03-10',
        authorization: `Bearer ${GITHUB_TOKEN}`,
      });
      expect(piecesIn(url + body, GITHUB_TOKEN)).toEqual([]);
    }
  });

  it('names the student without the email address of the account', async () => {
    const { github, server } = await fakeGithub();
    await submit(server);
    const author = { name: 'student', email: '1+student@users.noreply.github.com' };
    expect(github.newCommits('student/mindmap-kb', BRANCH)).toMatchObject([
      { author, committer: author },
    ]);
  });

  it('counts several additions of one kind', async () => {
    const [, term] = sampleDrafts;
    if (term?.content.kind !== 'term') throw new Error('expected a term');
    const second: KbDraft = {
      ...term,
      content: { ...term.content, term: { ...term.content.term, id: 'cluster-sampling' } },
    };
    const { github, server } = await fakeGithub();
    expect((await submit(server, { drafts: [term, second] })).result).toEqual(pullRequest(3));
    expect(github.pullRequests[0]?.title).toBe('feat(kb): add 2 glossary terms to statistics');
  });

  it('builds on the files that are on GitHub now, not on older ones', async () => {
    const { github, server } = await fakeGithub();
    github.addFork('student/mindmap-kb');
    const glossary = JSON.parse(PUBLISHED['subjects/statistics/glossary.json'] ?? '');
    const merged = { ...glossary.terms[0], id: 'merged-by-somebody-else' };
    github.commitUpstream({
      ...PUBLISHED,
      'README.md': '# A newer readme\n',
      'subjects/statistics/glossary.json': JSON.stringify({
        ...glossary,
        terms: [...glossary.terms, merged],
      }),
    });

    expect((await submit(server)).result).toEqual(pullRequest(3));
    const files = expectOneContribution(github);
    const terms = parsed(files, 'subjects/statistics/glossary.json').terms;
    expect(terms.slice(-2).map(({ id }: { id: string }) => id)).toEqual([
      'merged-by-somebody-else',
      'stratified-sampling',
    ]);
    expect(terms).toHaveLength(glossary.terms.length + 2);
  });
});

describe('a new subject', () => {
  const NEW_BRANCH = 'contrib/administrative-procedure-20261221201530123';
  const { subject, flashcards } = finishedSet(appealReply);
  const newSubject = { ...subject, flashcards };
  const submitNew = (server: MockAiServer, startedAt = STARTED_AT) =>
    send(server, { newSubject, startedAt });

  it('becomes one commit with its files and one pull request, without any flashcard', async () => {
    const { github, server } = await fakeGithub();
    const { result, steps } = await submitNew(server);
    expect(result).toEqual(pullRequest(3));
    expect(steps).toEqual(SUBMIT_STEPS);

    const [commit, ...others] = github.newCommits('student/mindmap-kb', NEW_BRANCH);
    expect(others).toEqual([]);
    const folder = 'subjects/administrative-procedure';
    expect(Object.keys(commit?.files ?? {}).sort()).toEqual([
      `${folder}/glossary.json`,
      `${folder}/subject.json`,
      `${folder}/topics/appeal-deadline.json`,
      `${folder}/topics/appeal.json`,
    ]);
    const title = 'feat(kb): add the subject administrative-procedure';
    expect(commit?.message).toBe(title);
    expect(github.pullRequests).toMatchObject([
      {
        title,
        body: expect.stringContaining(
          [
            'Adds the new subject `administrative-procedure` with 2 topics and 1 glossary term.',
            '- topic `appeal`\n- topic `appeal-deadline`\n- glossary term `final-decision`',
          ].join('\n\n'),
        ),
        head: `student:${NEW_BRANCH}`,
      },
    ]);
    expect(flashcards).toHaveLength(2);
    const everything = github.everything() + server.requests.map(({ body }) => body).join();
    for (const { id, question, answer } of flashcards) {
      for (const text of [id, question.pl, question.en, answer.pl, answer.en]) {
        expect(everything).not.toContain(text);
      }
    }
    expect(everything).not.toContain('flashcard');
  });

  it('is finished by a second run and not sent twice', async () => {
    const { github, server } = await fakeGithub();
    await submitNew(server);
    const { result, sent } = await submitNew(server);
    expect(result).toEqual(pullRequest(3));
    expect(sent.filter(isWrite)).toEqual([]);
    expect(github.pullRequests).toHaveLength(1);
  });

  const withSubject = {
    ...PUBLISHED,
    'subjects/administrative-procedure/subject.json': '{ "written": "by somebody else" }',
  };

  it('never overwrites one that mindmap-kb has already', async () => {
    const { github, server } = await fakeGithub({ files: withSubject });
    const { result, sent } = await submitNew(server);
    expect(result).toEqual(failure('subject-taken'));
    expect(sent.filter(isWrite)).toEqual([]);
    expect(github.forks()).toEqual([]);
  });

  it('still leads to its open pull request when the id was taken since', async () => {
    const { github, server } = await fakeGithub();
    await submitNew(server);
    github.commitUpstream(withSubject);
    expect((await submitNew(server)).result).toEqual(pullRequest(3));
    expect((await submitNew(server, STARTED_AT + 1)).result).toEqual(failure('subject-taken'));
  });

  it('is refused by the gates before anything is written', async () => {
    const { server } = await fakeGithub();
    const description = { pl: 'Mówi dr Jan Testowy.', en: 'Text.' };
    const { result, sent } = await send(server, {
      newSubject: { ...newSubject, description },
      startedAt: STARTED_AT,
    });
    expect(result).toMatchObject({ code: 'invalid', findings: [{ gate: 3, code: 'lecturer' }] });
    expect(sent.filter(isWrite)).toEqual([]);
  });
});

describe('the repository of the student', () => {
  it.each(['student/mindmap-kb', 'student/my-kb.copy', 'Student/mindmap-kb'])(
    'uses the existing fork %s',
    async (fork) => {
      const { github, server } = await fakeGithub({ login: fork.split('/')[0] ?? '' });
      github.addFork(fork);
      expect((await submit(server)).result).toEqual(pullRequest(3));
      expect(github.forks()).toEqual([fork]);
      expectOneContribution(github, fork);
    },
  );

  it('uses the name that GitHub gives to a new fork', async () => {
    const { github, server } = await fakeGithub({ forkName: 'mindmap-kb-1' });
    expect((await submit(server)).result).toEqual(pullRequest(3));
    expectOneContribution(github, 'student/mindmap-kb-1');
  });

  it('is mindmap-kb itself for its owner', async () => {
    const { github, server } = await fakeGithub({ login: 'olortano' });
    const { result, sent } = await submit(server);
    expect(result).toEqual(pullRequest(3));
    expect(sent.filter((line) => line.endsWith('/forks'))).toEqual([]);
    expect(github.forks()).toEqual([]);
    expectOneContribution(github, UPSTREAM);
  });

  it('may need a while until it is filled', async () => {
    const { github, server } = await fakeGithub({ forkEmptyFor: 5 });
    const { result, waits } = await submit(server);
    expect(result).toEqual(pullRequest(3));
    expect(waits).toEqual([1000, 2000, 4000]);
    expectOneContribution(github);
  });

  it('is given up after a minute, and a later run finishes the work', async () => {
    const { github, server } = await fakeGithub({ forkEmptyFor: 16 });
    const { result, waits } = await submit(server);
    expect(result).toEqual(failure('fork-not-ready'));
    expect(waits.reduce((sum, ms) => sum + ms, 0)).toBe(60_000);
    expect(github.pullRequests).toEqual([]);
    expect((await submit(server)).result).toEqual(pullRequest(3));
    expectOneContribution(github);
  });

  it.each([
    ['of somebody else', { full_name: 'mallory/mindmap-kb', fork: true }],
    ['that is no fork', { full_name: 'student/mindmap-kb', fork: false }],
    ['with a path', { full_name: 'student/x/../../y', fork: true }],
    ['with dots only', { full_name: 'student/..', fork: true }],
    ['named like the token', { full_name: GITHUB_TOKEN, fork: true }],
  ])('is refused when GitHub names one %s', async (_name, reply) => {
    const { github, server } = await fakeGithub();
    github.intercept = ({ url }) =>
      url.endsWith('/forks') ? { status: 202, body: JSON.stringify(reply) } : undefined;
    const { result, sent } = await submit(server);
    expect(result).toEqual(failure('bad-response'));
    expect(sent.at(-1)).toMatch(/\/forks$/);
  });

  it('has to be synced on GitHub when it misses newer workflow files', async () => {
    const { github, server } = await fakeGithub();
    const message =
      'refusing to allow an OAuth App to create or update workflow `.github/workflows/kb-ci.yml` without `workflow` scope';
    github.intercept = ({ method, url }) =>
      method === 'POST' && url.endsWith('/git/refs')
        ? { status: 422, body: JSON.stringify({ message }) }
        : undefined;
    const { result, waits } = await submit(server);
    expect(result).toEqual(failure('fork-outdated', 422));
    expect(waits).toEqual([]);
  });
});

describe('a run after one that stopped', () => {
  type Stop = (
    send: GithubEnvironment['send'],
    ...sent: Parameters<GithubEnvironment['send']>
  ) => Promise<Response>;
  const stops: readonly (readonly [string, Stop])[] = [
    [
      'before the request arrived',
      async () => {
        throw new Error('connection reset');
      },
    ],
    [
      'after GitHub did the work, with the reply lost',
      async (send, url, init) => {
        await (await send(url, init)).text();
        throw new Error('connection reset');
      },
    ],
  ];

  it.each(stops)('converges wherever it stopped, %s', async (_name, stop) => {
    const { server } = await fakeGithub();
    const whole = (await submit(server)).sent;
    expect(whole.filter(isWrite)).toHaveLength(6);

    for (const [position, line] of whole.entries()) {
      const { github, server } = await fakeGithub();
      const { environment } = githubHarness(server);
      let requests = 0;
      const first = await submit(
        server,
        {},
        {
          send: (url, init) => {
            requests += 1;
            return requests === position + 1
              ? stop(environment.send, url, init)
              : environment.send(url, init);
          },
        },
      );
      expect(first.result, line).toEqual(failure('unreachable'));
      expect((await submit(server)).result, line).toEqual(pullRequest(3));
      expect(github.forks(), line).toEqual(['student/mindmap-kb']);
      expectOneContribution(github);
    }
  });

  it('changes nothing visible after a whole one', async () => {
    const { github, server } = await fakeGithub();
    await submit(server);
    const files = expectOneContribution(github);
    const { result, sent } = await submit(server);
    expect(result).toEqual(pullRequest(3));
    expect(sent.filter(isWrite)).toEqual([]);
    expect(expectOneContribution(github)).toEqual(files);
  });

  it('with a new start time is a new contribution', async () => {
    const { github, server } = await fakeGithub();
    await submit(server);
    expect((await submit(server, { startedAt: STARTED_AT + 1 })).result).toEqual(pullRequest(4));
    expect(github.branches('student/mindmap-kb')).toEqual([
      'main',
      BRANCH,
      'contrib/statistics-20261221201530124',
    ]);
  });

  it('finds a pull request that the first search missed', async () => {
    const { github, server } = await fakeGithub();
    await submit(server);
    let searches = 0;
    github.intercept = ({ method, url }) => {
      if (method !== 'GET' || !url.includes('/pulls?')) return undefined;
      searches += 1;
      return searches === 1 ? { body: '[]' } : undefined;
    };
    expect((await submit(server)).result).toEqual(pullRequest(3));
    expect(searches).toBe(2);
    expectOneContribution(github);
  });

  it('is not fooled by a list with pull requests of other people', async () => {
    const { github, server } = await fakeGithub();
    const other = { html_url: `https://github.com/${UPSTREAM}/pull/1`, head: { label: 'a:b' } };
    github.intercept = ({ url }) =>
      url.includes('/pulls?') ? { body: JSON.stringify([other]) } : undefined;
    expect((await submit(server)).result).toEqual(pullRequest(3));
  });
});

describe('a contribution that must not leave', () => {
  it('ends with the findings before anything is written', async () => {
    const { github, server } = await fakeGithub();
    const before = github.everything();
    const { result, sent, steps } = await submit(server, { drafts: [] });
    expect(result).toEqual({
      ok: false,
      code: 'invalid',
      status: null,
      findings: [
        {
          gate: 1,
          file: 'subjects/statistics/',
          path: '',
          code: 'empty-contribution',
          detail: null,
        },
      ],
    });
    expect(sent.filter(isWrite)).toEqual([]);
    expect(steps.at(-1)).toBe('check');
    expect(github.everything()).toBe(before);
  });

  it.each([
    ['the token', GITHUB_TOKEN],
    [
      'a piece of the token over two lines',
      `${GITHUB_TOKEN.slice(6, 12)}\n${GITHUB_TOKEN.slice(12, 20)}`,
    ],
  ])('is stopped when a text holds %s', async (_name, secret) => {
    const drafts = sampleDrafts.map((draft): KbDraft => {
      if (draft.content.kind !== 'topic') return draft;
      const { topic } = draft.content;
      const body = { pl: `Notatka ${secret}`, en: topic.body.en };
      return { ...draft, content: { ...draft.content, topic: { ...topic, body } } };
    });
    const { github, server } = await fakeGithub();
    const { result, sent } = await submit(server, { drafts });
    expect(['secret-in-content', 'invalid']).toContain(result.ok ? 'sent' : result.code);
    expect(sent.filter(isWrite)).toEqual([]);
    expect(github.forks()).toEqual([]);
  });

  it('is refused by the four gates, and nothing is written', async () => {
    const { github, server } = await fakeGithub();
    const drafts = JSON.parse(
      JSON.stringify(sampleDrafts)
        .replace('share * n', 'n / (share - 0.2)')
        .replace('Osobne losowanie', 'Pytania: jan.testowy@example.com'),
    );
    const { result, sent } = await submit(server, { drafts });
    const place = { path: expect.any(String), detail: expect.any(String) };
    expect(result).toEqual({
      ...failure('invalid'),
      findings: [
        { gate: 2, file: NEW_FILES[0], code: 'division-by-zero', ...place },
        { gate: 3, file: NEW_FILES[1], code: 'email', ...place },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('jan.testowy');
    expect(sent.filter(isWrite)).toEqual([]);
    expect(github.forks()).toEqual([]);
  });

  it('needs a subject that exists', async () => {
    const drafts = sampleDrafts.map((draft) => ({ ...draft, subjectId: 'philosophy' }));
    const { server } = await fakeGithub();
    const { result, sent } = await submit(server, { subjectId: 'philosophy', drafts });
    expect(result).toEqual(failure('unknown-subject'));
    expect(sent.filter(isWrite)).toEqual([]);
  });
});

describe('before the first request', () => {
  it.each([
    ['signed-out', () => keychain.keys.clear(), {}],
    ['keychain', () => keychain.failNext('locked'), {}],
    ['offline', () => keychain.failNext('must not be asked'), { isOnline: () => false }],
  ])('ends with %s', async (code, prepare, changes) => {
    prepare();
    const { server } = await fakeGithub();
    const { result, sent } = await submit(server, {}, changes);
    expect(result).toEqual(failure(code));
    expect(sent).toEqual([]);
  });

  it('ends when the student has already cancelled', async () => {
    const { server } = await fakeGithub();
    const { result, sent } = await submit(server, { signal: AbortSignal.abort() });
    expect(result).toEqual(failure('cancelled'));
    expect(sent).toEqual([]);
  });

  it('ends when the student cancels while the keychain waits for an answer', async () => {
    const student = new AbortController();
    const { server } = await fakeGithub();
    const { result, sent } = await submit(server, {
      signal: student.signal,
      onStep: () => queueMicrotask(() => student.abort()),
    });
    expect(result).toEqual(failure('cancelled'));
    expect(sent).toEqual([]);
  });
});

describe('what GitHub can answer', () => {
  const message = (text: string) => JSON.stringify({ message: text });
  it.each<[string, MockAnswer, string]>([
    ['401', { status: 401, body: message('Bad credentials') }, 'rejected-token'],
    ['403', { status: 403, body: message('Resource not accessible') }, 'rejected-request'],
    [
      '403 without requests left',
      { status: 403, headers: { 'X-RateLimit-Remaining': '0' } },
      'rate-limited',
    ],
    ['403 with a time to wait', { status: 403, headers: { 'Retry-After': '60' } }, 'rate-limited'],
    [
      '403 of the secondary limit',
      { status: 403, body: message('You have exceeded a secondary rate limit.') },
      'rate-limited',
    ],
    ['429', { status: 429 }, 'rate-limited'],
    ['404', { status: 404, body: message('Not Found') }, 'rejected-request'],
    ['500', { status: 500, body: message('Oops') }, 'github-error'],
    ['503', { status: 503, body: '<h1>Unicorn!</h1>' }, 'github-error'],
    ['302', { status: 302, headers: { Location: 'https://example.com/steal' } }, 'bad-response'],
    ['garbage', { status: 200, body: '<h1>Log in to the Wi-Fi</h1>' }, 'bad-response'],
    ['half of a JSON', { status: 200, body: '{"login": "stu' }, 'bad-response'],
    ['nothing', { status: 200, body: '' }, 'bad-response'],
    ['too much', { status: 200, body: `"${'x'.repeat(2 * 1024 * 1024)}"` }, 'bad-response'],
  ])('%s', async (_name, answer, code) => {
    const { github, server } = await fakeGithub();
    github.intercept = () => answer;
    const { result, sent } = await submit(server);
    expect(result).toEqual(failure(code, answer.status ?? null));
    expect(sent).toEqual(['GET https://api.github.com/user']);
  });

  it('keeps the token away from the target of a redirect', async () => {
    const other = await fakeGithub();
    const { github, server } = await fakeGithub();
    github.intercept = () => ({ status: 307, headers: { Location: `${other.server.url}/user` } });
    expect((await submit(server)).result).toEqual(failure('bad-response', 307));
    expect(other.server.requests).toEqual([]);
  });

  const replies = (matches: (request: ReceivedRequest) => boolean, body: unknown) => ({
    matches,
    body: JSON.stringify(body),
  });
  it.each([
    ['a login with a path', replies(({ url }) => url === '/user', { login: '../olortano' })],
    ['the token as the login', replies(({ url }) => url === '/user', { login: GITHUB_TOKEN })],
    [
      'the token as the id',
      replies(({ url }) => url === '/user', { login: 'a', id: GITHUB_TOKEN }),
    ],
    ['no commit', replies(({ url }) => url.includes('/ref/'), { object: { sha: 'main' } })],
    [
      'a tree without its end',
      replies(({ url }) => url.includes('/trees/'), { truncated: true, tree: [] }),
    ],
    ['no tree', replies(({ url }) => url.includes('/trees/'), { truncated: false })],
    [
      'a file that is no text',
      replies(({ url }) => url.includes('/blobs/'), { encoding: 'base64', content: '/9j/4AAQ' }),
    ],
    [
      'a file in no base64',
      replies(({ url }) => url.includes('/blobs/'), { encoding: 'base64', content: '{}' }),
    ],
    [
      'a file in another encoding',
      replies(({ url }) => url.includes('/blobs/'), { encoding: 'utf-8', content: 'e30=' }),
    ],
    ['no list of pull requests', replies(({ url }) => url.includes('/pulls?'), {})],
    [
      'a pull request somewhere else',
      replies(({ method, url }) => method === 'POST' && url.endsWith('/pulls'), {
        html_url: `https://github.com/mallory/mindmap-kb/pull/3?t=${GITHUB_TOKEN}`,
      }),
    ],
  ])('refuses %s', async (_name, { matches, body }) => {
    const { github, server } = await fakeGithub();
    github.intercept = (request) => (matches(request) ? { body } : undefined);
    expect((await submit(server)).result).toEqual(failure('bad-response'));
  });

  it('reports a pull request that GitHub refuses for another reason', async () => {
    const { github, server } = await fakeGithub();
    github.intercept = ({ method, url }) =>
      method === 'POST' && url.endsWith('/pulls')
        ? { status: 422, body: message('Validation Failed') }
        : undefined;
    expect((await submit(server)).result).toEqual(failure('rejected-request', 422));
  });
});

describe('a connection that ends in the middle', () => {
  it('is offline when the network went away', async () => {
    const { github, server } = await fakeGithub();
    const { environment } = githubHarness(server);
    let isOnline = true;
    const send: GithubEnvironment['send'] = async (url, init) => {
      if (!url.endsWith('/forks')) return environment.send(url, init);
      isOnline = false;
      throw new Error(`error sending request with ${GITHUB_TOKEN}`);
    };
    const { result, steps } = await submit(server, {}, { send, isOnline: () => isOnline });
    expect(result).toEqual(failure('offline'));
    expect(steps.at(-1)).toBe('fork');
    expect(github.forks()).toEqual([]);
  });

  it.each(['before-headers', 'inside-body'] as const)(
    'times out after 30 seconds of silence %s',
    async (stall) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { github, server } = await fakeGithub();
      github.intercept = () => {
        if (stall === 'before-headers') vi.advanceTimersByTime(30_000);
        return { stall, body: '{"login": "student"}' };
      };
      const { environment } = githubHarness(server);
      const send: GithubEnvironment['send'] = async (url, init) => {
        const response = await environment.send(url, init);
        vi.advanceTimersByTime(29_999);
        expect(init.signal?.aborted).toBe(false);
        vi.advanceTimersByTime(1);
        return response;
      };
      expect((await submit(server, {}, { send })).result).toEqual(failure('timeout'));
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(SUBMIT_STEPS)('stops when the student cancels at the step %s', async (step) => {
    const student = new AbortController();
    const { github, server } = await fakeGithub();
    const { result, steps } = await submit(server, {
      signal: student.signal,
      onStep: (current) => {
        if (current === step) student.abort();
      },
    });
    expect(result).toEqual(failure('cancelled'));
    expect(steps.at(-1)).toBe(step);
    expect(github.pullRequests).toEqual([]);
  });

  it('stops when the student cancels a request or a wait', async () => {
    const student = new AbortController();
    const { github, server } = await fakeGithub();
    github.intercept = ({ url }) => {
      if (!url.endsWith('/forks')) return undefined;
      student.abort();
      return { stall: 'before-headers' };
    };
    expect((await submit(server, { signal: student.signal })).result).toEqual(failure('cancelled'));

    const later = new AbortController();
    const slow = await fakeGithub({ forkEmptyFor: 100 });
    const wait = async () => later.abort();
    const { result } = await submit(slow.server, { signal: later.signal }, { wait });
    expect(result).toEqual(failure('cancelled'));
  });
});

describe('a GitHub that repeats the token', () => {
  it('gets it into no result, console line, file, commit or pull request', async () => {
    const { github, server } = await fakeGithub({ isEchoing: true, forkEmptyFor: 3 });
    const { result } = await submit(server);
    expect(result).toEqual(pullRequest(3));
    expect((await submit(server)).result).toEqual(pullRequest(3));
    expectOneContribution(github);
    expect(github.everything()).toContain('stratum-sample-size');
    expect(piecesIn(github.everything(), GITHUB_TOKEN)).toEqual([]);
  });

  it.each([400, 401, 403, 404, 409, 422, 429, 500])(
    'gets it into no failure with status %i, at any request',
    async (status) => {
      const { sent } = await submit((await fakeGithub()).server);
      for (const position of sent.keys()) {
        const { github, server } = await fakeGithub();
        let requests = 0;
        github.intercept = ({ headers }) => {
          requests += 1;
          return requests <= position
            ? undefined
            : { status, body: message(String(headers.authorization)) };
        };
        const { result } = await submit(server);
        expect(result.ok).toBe(false);
        expect(piecesIn(github.everything(), GITHUB_TOKEN)).toEqual([]);
      }
    },
  );

  const message = (text: string) => JSON.stringify({ message: text });
});
