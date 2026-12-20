import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TutorPrompt } from '../domain/tutor/prompt';
import type { CloudProvider, ProviderSettings } from '../domain/tutor/provider';
import { ApiKeySecret } from '../secrets/api-key-secret';
import { type MockAiServer, type MockAnswer, mockAiServer } from '../testing/mock-ai-server';
import { type AiEnvironment, type AiRequest, askModel } from './ask-model';

const KEY = 'Zq8Wv2Lx7Rt4Np9Bd6Hs1Mc5Yf3Kg0Tj';
const PROMPT: TutorPrompt = {
  system: 'You are a tutor.',
  messages: [
    { role: 'user', text: 'What is entropy?' },
    { role: 'assistant', text: 'A measure of disorder.' },
    { role: 'user', text: 'Prościej, proszę.' },
  ],
};
const CHAT_MESSAGES = [
  { role: 'system', content: 'You are a tutor.' },
  { role: 'user', content: 'What is entropy?' },
  { role: 'assistant', content: 'A measure of disorder.' },
  { role: 'user', content: 'Prościej, proszę.' },
];

const realFetch = fetch;
const servers: MockAiServer[] = [];
let consoleOutput: unknown[][] = [];

beforeEach(() => {
  consoleOutput = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => {
      consoleOutput.push(args);
    });
  }
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function serve(answer: Parameters<typeof mockAiServer>[0]): Promise<MockAiServer> {
  const server = await mockAiServer(answer);
  servers.push(server);
  return server;
}

/** Sends what would leave for the internet to `server` instead. Returns the original requests. */
function divertInternetTo(server: MockAiServer) {
  const outgoing: { readonly url: string; readonly init: RequestInit }[] = [];
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    outgoing.push({ url, init });
    const { pathname, search } = new URL(url);
    return realFetch(server.url + pathname + search, init);
  });
  return outgoing;
}

const cloud = (provider: CloudProvider, model = 'some-model'): ProviderSettings => ({
  provider,
  model,
  baseUrl: null,
});
const custom = (server: Pick<MockAiServer, 'url'>): ProviderSettings => ({
  provider: 'custom',
  model: 'some-model',
  baseUrl: `${server.url}/v1`,
});

function environment(changes: Partial<AiEnvironment> = {}): AiEnvironment {
  return { readKey: async () => new ApiKeySecret(KEY), isOnline: () => true, ...changes };
}

/** Every test asks through here, so no reply and no console line may ever hold a part of the key. */
async function ask(
  request: Pick<AiRequest, 'settings'> & Partial<AiRequest>,
  changes: Partial<AiEnvironment> = {},
) {
  const reply = await askModel({ prompt: PROMPT, ...request }, environment(changes));
  const visible = JSON.stringify(reply) + consoleOutput.flat().map(String).join('\n');
  expect(piecesOfKeyIn(visible)).toEqual([]);
  expect(consoleOutput).toEqual([]);
  return reply;
}

function piecesOfKeyIn(text: string): string[] {
  const pieces = Array.from({ length: KEY.length - 7 }, (_, start) => KEY.slice(start, start + 8));
  return pieces.filter((piece) => text.includes(piece));
}

const json = (value: unknown, status = 200): MockAnswer => ({
  status,
  body: JSON.stringify(value),
});
const chatReply = (content: unknown, finish_reason = 'stop') =>
  json({ choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason }] });
const claudeReply = (content: unknown, stop_reason = 'end_turn') =>
  json({ type: 'message', role: 'assistant', content, stop_reason });
const geminiReply = (parts: unknown, finishReason = 'STOP') =>
  json({ candidates: [{ content: { role: 'model', parts }, finishReason }] });

/** The one request the server got, with the headers that hold a part of the key. */
function onlyRequest(server: MockAiServer) {
  expect(server.requests).toHaveLength(1);
  const [request] = server.requests;
  if (!request) throw new Error('The server got no request');
  expect(piecesOfKeyIn(request.url + request.body)).toEqual([]);
  const keyHeaders = Object.entries(request.headers).filter(
    ([, value]) => piecesOfKeyIn(String(value)).length > 0,
  );
  return { ...request, body: JSON.parse(request.body), keyHeaders: Object.fromEntries(keyHeaders) };
}

describe('cloud providers', () => {
  it.each([
    ['OpenAI', 'openai', 'https://api.openai.com/v1/chat/completions'],
    ['xAI', 'xai', 'https://api.x.ai/v1/chat/completions'],
    ['OpenRouter', 'openrouter', 'https://openrouter.ai/api/v1/chat/completions'],
  ] as const)('asks %s with chat completions', async (_name, provider, url) => {
    const server = await serve(chatReply('Entropy is messiness.'));
    const outgoing = divertInternetTo(server);
    const readKey = vi.fn(async () => new ApiKeySecret(KEY));

    expect(await ask({ settings: cloud(provider, 'vendor/model-1') }, { readKey })).toEqual({
      ok: true,
      text: 'Entropy is messiness.',
      isTruncated: false,
    });

    expect(readKey.mock.calls).toEqual([[provider]]);
    expect(outgoing.map((request) => request.url)).toEqual([url]);
    const request = onlyRequest(server);
    expect(request.method).toBe('POST');
    expect(request.headers['content-type']).toBe('application/json');
    expect(request.keyHeaders).toEqual({ authorization: `Bearer ${KEY}` });
    expect(request.body).toEqual({
      model: 'vendor/model-1',
      messages: CHAT_MESSAGES,
      stream: false,
    });
  });

  it('asks Anthropic with messages and reads only the text blocks', async () => {
    const server = await serve(
      claudeReply([
        { type: 'thinking', thinking: 'The student wants less.', signature: 'abc' },
        { type: 'text', text: 'Entropy is ' },
        { type: 'text', text: 'messiness.' },
      ]),
    );
    const outgoing = divertInternetTo(server);

    expect(await ask({ settings: cloud('anthropic', 'claude-opus-5-5') })).toEqual({
      ok: true,
      text: 'Entropy is messiness.',
      isTruncated: false,
    });

    expect(outgoing.map(({ url }) => url)).toEqual(['https://api.anthropic.com/v1/messages']);
    const request = onlyRequest(server);
    expect(request.method).toBe('POST');
    expect(request.headers).toMatchObject({
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    });
    expect(request.keyHeaders).toEqual({ 'x-api-key': KEY });
    expect(request.body).toEqual({
      model: 'claude-opus-5-5',
      max_tokens: 16_000,
      system: 'You are a tutor.',
      messages: CHAT_MESSAGES.slice(1),
    });
  });

  it('asks Gemini with generateContent and skips its thoughts', async () => {
    const server = await serve(
      geminiReply([
        { text: 'The student wants less.', thought: true },
        { text: 'Entropy is ' },
        { text: 'messiness.' },
      ]),
    );
    const outgoing = divertInternetTo(server);

    expect(await ask({ settings: cloud('gemini', 'gemini-3-pro') })).toEqual({
      ok: true,
      text: 'Entropy is messiness.',
      isTruncated: false,
    });

    expect(outgoing.map(({ url }) => url)).toEqual([
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3-pro:generateContent',
    ]);
    const request = onlyRequest(server);
    expect(request.method).toBe('POST');
    expect(request.headers['content-type']).toBe('application/json');
    expect(request.keyHeaders).toEqual({ 'x-goog-api-key': KEY });
    expect(request.body).toEqual({
      systemInstruction: { parts: [{ text: 'You are a tutor.' }] },
      contents: [
        { role: 'user', parts: [{ text: 'What is entropy?' }] },
        { role: 'model', parts: [{ text: 'A measure of disorder.' }] },
        { role: 'user', parts: [{ text: 'Prościej, proszę.' }] },
      ],
    });
  });

  it.each([
    ['models/gemini-3-pro', '/v1beta/models/gemini-3-pro:generateContent'],
    ['a/../../files', '/v1beta/models/a%2F..%2F..%2Ffiles:generateContent'],
  ])('keeps the Gemini model %s inside the models path', async (model, path) => {
    const server = await serve(geminiReply([{ text: 'Yes.' }]));
    divertInternetTo(server);

    expect(await ask({ settings: cloud('gemini', model) })).toMatchObject({ ok: true });
    expect(server.requests.map(({ url }) => url)).toEqual([path]);
  });

  it('tells the browser to send no cookies and no referrer, and to store nothing', async () => {
    const outgoing = divertInternetTo(await serve(chatReply('Yes.')));
    await ask({ settings: cloud('openrouter') });
    expect(outgoing[0]?.init).toMatchObject({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
    });
  });
});

describe('local and custom providers', () => {
  it.each([
    ['Ollama', 'ollama'],
    ['LM Studio', 'lm-studio'],
  ] as const)('asks %s without a key, even with no network', async (_name, provider) => {
    const server = await serve(chatReply('Entropy is messiness.'));
    const readKey = vi.fn(async () => new ApiKeySecret(KEY));
    const settings = { provider, model: 'gemma3:4b', baseUrl: `${server.url}/v1` };

    expect(await ask({ settings }, { readKey, isOnline: () => false })).toEqual({
      ok: true,
      text: 'Entropy is messiness.',
      isTruncated: false,
    });

    expect(readKey).not.toHaveBeenCalled();
    const request = onlyRequest(server);
    expect(request).toMatchObject({ method: 'POST', url: '/v1/chat/completions', keyHeaders: {} });
    expect(request.headers).not.toHaveProperty('authorization');
    expect(request.body).toEqual({ model: 'gemma3:4b', messages: CHAT_MESSAGES, stream: false });
  });

  it('asks a custom server with the key saved for that server', async () => {
    const server = await serve(chatReply('Entropy is messiness.'));
    const readKey = vi.fn(async () => new ApiKeySecret(`${KEY}\n`));

    expect(await ask({ settings: custom(server) }, { readKey })).toMatchObject({ ok: true });

    expect(readKey.mock.calls).toEqual([[`custom:${server.url}`]]);
    const request = onlyRequest(server);
    expect(request.url).toBe('/v1/chat/completions');
    expect(request.keyHeaders).toEqual({ authorization: `Bearer ${KEY}` });
    expect(request.body).toEqual({ model: 'some-model', messages: CHAT_MESSAGES, stream: false });
  });

  it.each([
    ['no key', null],
    ['a blank key', new ApiKeySecret(' ')],
  ])('asks a custom server with %s', async (_name, secret) => {
    const server = await serve(chatReply('Entropy is messiness.'));

    expect(await ask({ settings: custom(server) }, { readKey: async () => secret })).toEqual({
      ok: true,
      text: 'Entropy is messiness.',
      isTruncated: false,
    });
    expect(onlyRequest(server).headers).not.toHaveProperty('authorization');
  });

  it('sends a custom https address to that address', async () => {
    const outgoing = divertInternetTo(await serve(chatReply('Yes.')));
    const settings = { provider: 'custom', model: 'm', baseUrl: 'https://ai.invalid/api' } as const;
    expect(await ask({ settings })).toMatchObject({ ok: true });
    expect(outgoing.map(({ url }) => url)).toEqual(['https://ai.invalid/api/chat/completions']);
  });

  it('reads an answer that a custom server sends as a list of blocks', async () => {
    const server = await serve(
      chatReply([
        { type: 'thinking', thinking: [{ type: 'text', text: 'Hm.' }] },
        { type: 'text', text: 'Entropy is messiness.' },
      ]),
    );
    expect(await ask({ settings: custom(server) })).toMatchObject({
      text: 'Entropy is messiness.',
    });
  });
});

describe('how an answer ends', () => {
  const claudeText = [{ type: 'text', text: 'Entropy is' }];
  const geminiText = [{ text: 'Entropy is' }];
  it.each([
    ['openai', 'length', chatReply('Entropy is', 'length')],
    ['anthropic', 'max_tokens', claudeReply(claudeText, 'max_tokens')],
    [
      'anthropic',
      'model_context_window_exceeded',
      claudeReply(claudeText, 'model_context_window_exceeded'),
    ],
    ['gemini', 'MAX_TOKENS', geminiReply(geminiText, 'MAX_TOKENS')],
  ] as const)('marks an answer of %s as truncated on %s', async (provider, _reason, answer) => {
    divertInternetTo(await serve(answer));
    expect(await ask({ settings: cloud(provider) })).toEqual({
      ok: true,
      text: 'Entropy is',
      isTruncated: true,
    });
  });

  it.each([
    ['openai', 'content_filter', chatReply('Entropy is', 'content_filter')],
    [
      'openai',
      'a refusal message',
      json({ choices: [{ message: { content: null, refusal: 'No.' }, finish_reason: 'stop' }] }),
    ],
    ['anthropic', 'refusal', claudeReply(claudeText, 'refusal')],
    ['gemini', 'a blocked prompt', json({ promptFeedback: { blockReason: 'SAFETY' } })],
    ...(
      ['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'ESCALATION'] as const
    ).map((reason) => ['gemini', reason, geminiReply(geminiText, reason)] as const),
  ] as const)('reports a refusal of %s on %s', async (provider, _reason, answer) => {
    divertInternetTo(await serve(answer));
    expect(await ask({ settings: cloud(provider) })).toEqual({
      ok: false,
      code: 'refused',
      status: 200,
    });
  });

  it.each([
    ['malformed JSON', 'openai', { body: '{"choices": [' }],
    ['a web page', 'openai', { body: '<!doctype html><title>Log in to the Wi-Fi</title>' }],
    ['nothing', 'openai', { body: '' }],
    ['JSON null', 'openai', { body: 'null' }],
    ['no choices', 'openai', json({ choices: [] })],
    ['a blank answer', 'openai', chatReply(' \n')],
    ['an answer that is not text', 'openai', chatReply(42)],
    ['only thinking', 'anthropic', claudeReply([{ type: 'thinking', thinking: 'Hm.' }])],
    ['no content', 'anthropic', claudeReply(undefined)],
    ['only thoughts', 'gemini', geminiReply([{ text: 'Hm.', thought: true }])],
    ['no candidates', 'gemini', json({})],
  ] as const)('calls %s from %s a bad response', async (_name, provider, answer) => {
    divertInternetTo(await serve(answer));
    expect(await ask({ settings: cloud(provider) })).toEqual({
      ok: false,
      code: 'bad-response',
      status: 200,
    });
  });
});

describe('failures reported by a provider', () => {
  const error = (message: string, more: object = {}) => ({ error: { message, ...more } });
  it.each([
    // Invalid keys, as the real services answered them.
    ['openai', 401, error(`Incorrect API key provided: ${KEY}.`), 'rejected-key'],
    [
      'anthropic',
      401,
      error('invalid x-api-key', { type: 'authentication_error' }),
      'rejected-key',
    ],
    ['openrouter', 401, error('No auth credentials found', { code: 401 }), 'rejected-key'],
    [
      'xai',
      400,
      { code: 'invalid-argument', error: `Incorrect API key provided: ${KEY}.` },
      'rejected-key',
    ],
    [
      'gemini',
      400,
      error('API key not valid.', { details: [{ reason: 'API_KEY_INVALID' }] }),
      'rejected-key',
    ],
    ['gemini', 403, error('Your API key was reported as leaked.'), 'rejected-key'],
    ['xai', 403, { code: 'forbidden', error: 'Your API key or team is blocked.' }, 'rejected-key'],
    [
      'anthropic',
      401,
      error('CORS requests are not allowed for this Organization because of its settings'),
      'rejected-request',
    ],

    ['openai', 404, error('No access.', { code: 'model_not_found' }), 'unknown-model'],
    ['anthropic', 404, error('model: claude-0', { type: 'not_found_error' }), 'unknown-model'],
    ['openrouter', 404, error('No endpoints found for a/b.', { code: 404 }), 'unknown-model'],
    ['openrouter', 400, error('a/b is not a valid model ID', { code: 400 }), 'unknown-model'],
    ['gemini', 404, error('models/x is not found for API version v1beta'), 'unknown-model'],

    ['openai', 429, error('Quota.', { code: 'insufficient_quota' }), 'no-credit'],
    ['openai', 429, error('Empty.', { code: 'credit_balance_exhausted' }), 'no-credit'],
    ['openai', 429, error('Limit.', { code: 'project_spend_limit_exceeded' }), 'no-credit'],
    ['anthropic', 400, error('Your credit balance is too low to access the API'), 'no-credit'],
    ['anthropic', 400, error('You have reached your specified API usage limits.'), 'no-credit'],
    [
      'anthropic',
      429,
      error('Limit.', { details: { error_code: 'enforced_spend_limit_reached' } }),
      'no-credit',
    ],
    ['anthropic', 402, error('Payment failed', { type: 'billing_error' }), 'no-credit'],
    ['openrouter', 402, error('Insufficient credits', { code: 402 }), 'no-credit'],
    ['openrouter', 403, error('Limit.', { metadata: { limit_source: 'key' } }), 'no-credit'],
    ['gemini', 400, error('Your project has depleted Prepay credits'), 'no-credit'],
    ['xai', 403, { error: "Your team doesn't have any credits yet." }, 'no-credit'],

    ['openai', 429, error('Too fast.', { code: 'rate_limit_exceeded' }), 'rate-limited'],
    ['anthropic', 429, error('Too fast.', { type: 'rate_limit_error' }), 'rate-limited'],
    [
      'gemini',
      429,
      error('You exceeded your current quota, please check your plan and billing details.'),
      'rate-limited',
    ],

    ['openrouter', 403, error('Flagged', { metadata: { flagged_input: 'x' } }), 'refused'],
    ['xai', 403, { error: 'Content violates usage guidelines.' }, 'refused'],
    ['openai', 400, error('Flagged.', { code: 'invalid_prompt' }), 'refused'],

    ['openai', 400, error('Too long.', { code: 'context_length_exceeded' }), 'rejected-request'],
    ['xai', 400, { code: 'invalid-argument', error: 'Bad field.' }, 'rejected-request'],
    ['gemini', 400, error('Bad field.', { status: 'INVALID_ARGUMENT' }), 'rejected-request'],
    ['openai', 403, error('Country, region, or territory not supported'), 'rejected-request'],
    ['anthropic', 413, error('Too large.', { type: 'request_too_large' }), 'rejected-request'],

    ['openrouter', 408, error('Your request timed out'), 'timeout'],
    ['anthropic', 504, error('Timed out.', { type: 'timeout_error' }), 'timeout'],
    ['anthropic', 500, error('Timed out.', { type: 'timeout_error' }), 'timeout'],
    ['openai', 500, error('Server error.'), 'provider-error'],
    ['gemini', 503, error('Overloaded.', { status: 'UNAVAILABLE' }), 'provider-error'],
    ['anthropic', 529, error('Overloaded.', { type: 'overloaded_error' }), 'provider-error'],
  ] as const)('reads %s %i %j as %s', async (provider, status, body, code) => {
    divertInternetTo(await serve(json(body, status)));
    expect(await ask({ settings: cloud(provider) })).toEqual({ ok: false, code, status });
  });

  it.each([
    [400, 'rejected-request'],
    [401, 'rejected-key'],
    [403, 'rejected-request'],
    [404, 'rejected-request'],
    [429, 'rate-limited'],
    [502, 'provider-error'],
    [304, 'bad-response'],
  ])('reads a %i without JSON as %s', async (status, code) => {
    divertInternetTo(await serve({ status, body: status === 304 ? '' : '<h1>Sorry</h1>' }));
    expect(await ask({ settings: cloud('openai') })).toEqual({ ok: false, code, status });
  });

  it.each([
    ['a rate limit', { error: { code: 429, message: 'Slow down' } }, 'rate-limited'],
    ['an unknown failure', { error: 'Something broke' }, 'provider-error'],
    [
      'a failure halfway through the answer',
      {
        choices: [
          {
            message: { content: 'Entropy is' },
            finish_reason: 'error',
            error: { code: 502, message: 'Provider disconnected' },
          },
        ],
      },
      'provider-error',
    ],
  ])('finds %s inside a reply with status 200', async (_name, body, code) => {
    divertInternetTo(await serve(json(body)));
    expect(await ask({ settings: cloud('openrouter') })).toEqual({ ok: false, code, status: 200 });
  });

  it('finds a missing Ollama model and a wrong path on a custom server', async () => {
    const ollama = await serve(json(error("model 'gemma9' not found, try pulling it first"), 404));
    const settings = { provider: 'ollama', model: 'gemma9', baseUrl: `${ollama.url}/v1` } as const;
    expect(await ask({ settings })).toMatchObject({ code: 'unknown-model', status: 404 });

    const other = await serve(json({ detail: 'Not Found' }, 404));
    expect(await ask({ settings: custom(other) })).toMatchObject({
      code: 'rejected-request',
      status: 404,
    });
  });

  it('asks for a key when a custom server wants one and none is saved', async () => {
    const server = await serve(json(error('Unauthorized'), 401));
    expect(await ask({ settings: custom(server) }, { readKey: async () => null })).toEqual({
      ok: false,
      code: 'missing-key',
      status: 401,
    });
  });
});

describe('failures before a request', () => {
  it.each(['openai', 'xai', 'anthropic', 'gemini', 'openrouter'] as const)(
    'sends nothing to %s without a key or without a network',
    async (provider) => {
      const server = await serve(chatReply('Yes.'));
      const outgoing = divertInternetTo(server);
      const settings = cloud(provider);
      const noKey = vi.fn(async () => null);

      expect(await ask({ settings }, { readKey: noKey })).toEqual({
        ok: false,
        code: 'missing-key',
        status: null,
      });
      expect(await ask({ settings }, { isOnline: () => false })).toEqual({
        ok: false,
        code: 'offline',
        status: null,
      });
      noKey.mockClear();
      expect(await ask({ settings }, { readKey: noKey, isOnline: () => false })).toMatchObject({
        code: 'offline',
      });

      expect(noKey).not.toHaveBeenCalled();
      expect(outgoing).toEqual([]);
      expect(server.requests).toEqual([]);
    },
  );

  it('sends nothing to a custom https server without a network', async () => {
    const outgoing = divertInternetTo(await serve(chatReply('Yes.')));
    const settings = { provider: 'custom', model: 'm', baseUrl: 'https://ai.invalid/v1' } as const;
    expect(await ask({ settings }, { isOnline: () => false })).toMatchObject({ code: 'offline' });
    expect(outgoing).toEqual([]);
  });

  it('reports a keychain that fails, without its error text', async () => {
    const outgoing = divertInternetTo(await serve(chatReply('Yes.')));
    const readKey = async () => {
      throw new Error(`Keychain item ${KEY} is locked`);
    };
    expect(await ask({ settings: cloud('openai') }, { readKey })).toEqual({
      ok: false,
      code: 'keychain',
      status: null,
    });
    expect(outgoing).toEqual([]);
  });

  it.each([
    ['a line break', `${KEY.slice(0, 16)}\n${KEY.slice(16)}`],
    ['a letter that headers cannot carry', `${KEY}ż`],
  ])('rejects a key with %s', async (_name, key) => {
    const outgoing = divertInternetTo(await serve(chatReply('Yes.')));
    const readKey = async () => new ApiKeySecret(key);
    for (const provider of ['openai', 'anthropic', 'gemini'] as const) {
      expect(await ask({ settings: cloud(provider) }, { readKey })).toEqual({
        ok: false,
        code: 'rejected-key',
        status: null,
      });
    }
    expect(outgoing).toEqual([]);
  });
});

describe('connections that fail', () => {
  it('tells a closed local app from a lost network', async () => {
    const server = await mockAiServer(chatReply('Yes.'));
    await server.close();
    const local = { provider: 'ollama', model: 'm', baseUrl: `${server.url}/v1` } as const;
    const unreachable = { ok: false, code: 'unreachable', status: null };

    expect(await ask({ settings: local }, { isOnline: () => false })).toEqual(unreachable);
    expect(await ask({ settings: custom(server) })).toEqual(unreachable);

    divertInternetTo(server);
    expect(await ask({ settings: cloud('openai') })).toEqual(unreachable);
    const isOnline = vi.fn(() => false).mockReturnValueOnce(true);
    expect(await ask({ settings: cloud('openai') }, { isOnline })).toEqual({
      ok: false,
      code: 'offline',
      status: null,
    });
  });

  it('reports an address with an impossible port as unreachable', async () => {
    const settings = { provider: 'ollama', model: 'm', baseUrl: 'http://localhost:99999' } as const;
    expect(await ask({ settings })).toMatchObject({ code: 'unreachable' });
  });

  it.each([301, 302, 307, 308])('does not follow a %i to another host', async (status) => {
    const other = await serve(chatReply('Yes.'));
    const server = await serve({ status, headers: { Location: `${other.url}/v1/steal` } });

    expect(await ask({ settings: custom(server) })).toEqual({
      ok: false,
      code: 'unreachable',
      status: null,
    });
    expect(server.requests).toHaveLength(1);
    expect(other.requests).toEqual([]);
  });
});

describe('waiting', () => {
  it.each(['before-headers', 'inside-body'] as const)(
    'times out when the server stalls %s',
    async (stall) => {
      const server = await serve({ ...chatReply('Yes.'), stall });
      expect(await ask({ settings: custom(server), timeoutMs: 100 })).toEqual({
        ok: false,
        code: 'timeout',
        status: null,
      });
      expect(server.requests).toHaveLength(1);
    },
  );

  const silentServer = { baseUrl: 'http://localhost:1/v1', model: 'm' };
  it.each<[string, ProviderSettings, number]>([
    ['2 minutes for a cloud provider', cloud('openai'), 120_000],
    ['2 minutes for a custom server', { provider: 'custom', ...silentServer }, 120_000],
    ['5 minutes for Ollama', { provider: 'ollama', ...silentServer }, 300_000],
    ['5 minutes for LM Studio', { provider: 'lm-studio', ...silentServer }, 300_000],
  ])('waits %s', async (_name, settings, limit) => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      (_url: string, { signal }: RequestInit) =>
        new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const settled = vi.fn();
    const reply = ask({ settings }).finally(settled);
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await reply).toMatchObject({ code: 'timeout' });
  });

  const cancelled = { ok: false, code: 'cancelled', status: null };

  it('sends nothing when the student has already cancelled', async () => {
    const server = await serve(chatReply('Yes.'));
    const readKey = vi.fn(async () => new ApiKeySecret(KEY));
    expect(
      await ask({ settings: custom(server), signal: AbortSignal.abort() }, { readKey }),
    ).toEqual(cancelled);
    expect(readKey).not.toHaveBeenCalled();
    expect(server.requests).toEqual([]);
  });

  it('sends nothing when the student cancels during the key lookup', async () => {
    const server = await serve(chatReply('Yes.'));
    const student = new AbortController();
    const readKey = async () => {
      student.abort();
      return new ApiKeySecret(KEY);
    };
    expect(await ask({ settings: custom(server), signal: student.signal }, { readKey })).toEqual(
      cancelled,
    );
    expect(server.requests).toEqual([]);
  });

  it('stops when the student cancels while the keychain waits for an answer', async () => {
    const student = new AbortController();
    const readKey = () => {
      queueMicrotask(() => student.abort());
      return new Promise<never>(() => undefined);
    };
    expect(await ask({ settings: cloud('openai'), signal: student.signal }, { readKey })).toEqual(
      cancelled,
    );
  });

  it('stops when the student cancels before an answer starts', async () => {
    const student = new AbortController();
    const server = await serve(() => {
      student.abort();
      return { stall: 'before-headers' };
    });
    expect(await ask({ settings: custom(server), signal: student.signal })).toEqual(cancelled);
    expect(server.requests).toHaveLength(1);
  });

  it('stops when the student cancels halfway through an answer', async () => {
    const student = new AbortController();
    const server = await serve({ ...chatReply('Yes.'), stall: 'inside-body' });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const response = await realFetch(url, init);
      queueMicrotask(() => student.abort());
      return response;
    });
    expect(await ask({ settings: custom(server), signal: student.signal })).toEqual(cancelled);
  });
});

describe('a hostile server', () => {
  it('cannot fill the memory with an endless reply', async () => {
    const limit = 2 * 1024 * 1024;
    const bodyOf = (content: string) => JSON.stringify({ choices: [{ message: { content } }] });
    const longest = 'a'.repeat(limit - bodyOf('').length);
    const server = await serve(() => ({
      body: bodyOf(server.requests.length === 1 ? longest : `${longest}a`),
    }));
    const settings = custom(server);
    expect(await ask({ settings })).toMatchObject({ ok: true, text: longest });
    expect(await ask({ settings })).toEqual({ ok: false, code: 'bad-response', status: 200 });
  });

  it('cannot break a letter that arrives in two parts', async () => {
    const server = await serve(chatReply('€'.repeat(300_001)));
    expect(await ask({ settings: custom(server) })).toMatchObject({ text: '€'.repeat(300_001) });
  });

  it.each([200, 400, 429])('cannot break the app with deep JSON and status %i', async (status) => {
    const deep = `${'['.repeat(100_000)}${']'.repeat(100_000)}`;
    const server = await serve({ status, body: `{"error": {"code": 429, "details": ${deep}}}` });
    expect(await ask({ settings: custom(server) })).toMatchObject({ ok: false, status });
  });

  it.each(['reached your ', 'prepay', 'reached your prepay '])(
    'cannot freeze the app with "%s" over and over',
    async (text) => {
      const server = await serve(json({ error: { message: text.repeat(60_000) } }, 429));
      expect(await ask({ settings: custom(server) })).toMatchObject({ code: 'rate-limited' });
    },
    2000,
  );
});

it.each(['none', 'x', 'lm-studio'])('leaves the word %s alone when it is the key', async (key) => {
  const text = 'x: none of it runs in lm-studio';
  const server = await serve(chatReply(text));
  const readKey = async () => new ApiKeySecret(key);
  expect(await ask({ settings: custom(server) }, { readKey })).toMatchObject({ text });
});

it('removes the key from an answer that repeats it', async () => {
  const server = await serve(({ headers }) => chatReply(`You sent ${headers.authorization}!`));
  expect(await ask({ settings: custom(server) })).toEqual({
    ok: true,
    text: 'You sent Bearer [REDACTED]!',
    isTruncated: false,
  });
});

it('removes a key that a server splits between two blocks', async () => {
  const blocks = [KEY.slice(0, 7), KEY.slice(7)].map((text) => ({ type: 'text', text }));
  const server = await serve(chatReply(blocks));
  expect(await ask({ settings: custom(server) })).toMatchObject({ text: '[REDACTED]' });
});
