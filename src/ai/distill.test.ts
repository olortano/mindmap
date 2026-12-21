import { afterEach, describe, expect, it, vi } from 'vitest';
import { chunkDocument } from '../domain/kb-intake/chunks';
import type { ChunkContent } from '../domain/kb-intake/reply';
import {
  pastedTranscript,
  readExtraction,
  type SourceDocument,
  type SourceResult,
} from '../domain/kb-intake/source-document';
import type { ProviderSettings } from '../domain/tutor/provider';
import { ApiKeySecret } from '../secrets/api-key-secret';
import extracted from '../testing/extracted-documents.json';
import {
  divertTo,
  type MockAiServer,
  type MockAnswer,
  mockAiServer,
  type ReceivedRequest,
} from '../testing/mock-ai-server';
import { appealReply, elasticityExercise, elasticityReply } from '../testing/sample-study-set';
import type { AiEnvironment } from './ask-model';
import { chunkCharacters, type DistillRequest, distill } from './distill';

const CLOUD: ProviderSettings = { provider: 'openai', model: 'some-model', baseUrl: null };
const KEY = 'Zq8Wv2Lx7Rt4Np9Bd6Hs1Mc5Yf3Kg0Tj';

const servers: MockAiServer[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

type Answer = object | string | MockAnswer;

const says = (content: string, finish_reason = 'stop'): MockAnswer => ({
  body: JSON.stringify({ choices: [{ message: { content }, finish_reason }] }),
});
const isRaw = (answer: Answer): answer is MockAnswer =>
  typeof answer === 'object' && ('body' in answer || 'status' in answer);

/** Answers in turn: a content as JSON, a text as it is, or a whole HTTP answer. */
async function modelSaying(...answers: readonly Answer[]): Promise<MockAiServer> {
  const left = [...answers];
  const server = await mockAiServer(() => {
    const answer = left.shift();
    if (answer === undefined) return { status: 500, body: '{"error": "asked too often"}' };
    if (isRaw(answer)) return answer;
    return says(typeof answer === 'string' ? answer : JSON.stringify(answer));
  });
  servers.push(server);
  vi.stubGlobal('fetch', divertTo(server));
  return server;
}

const environment = (changes: Partial<AiEnvironment> = {}): AiEnvironment => ({
  readKey: async () => new ApiKeySecret(KEY),
  isOnline: () => true,
  ...changes,
});

function documentOf(result: SourceResult | null): SourceDocument {
  if (!result?.ok) throw new Error(JSON.stringify(result));
  return result.document;
}
const chunksOf = (text: string, size = 12_000) =>
  chunkDocument(documentOf(pastedTranscript(text)), size);
const run = (request: Partial<DistillRequest>, changes: Partial<AiEnvironment> = {}) =>
  distill(
    { settings: CLOUD, chunks: chunksOf('Strona ma 14 dni.'), takenSubjectIds: [], ...request },
    environment(changes),
  );

const messagesOf = ({ body }: ReceivedRequest): { role: string; content: string }[] =>
  JSON.parse(body).messages;
const lastOf = (request: ReceivedRequest | undefined) =>
  request === undefined ? '' : (messagesOf(request).at(-1)?.content ?? '');

const text = (pl: string) => ({ pl, en: 'Text.' });
const withBody = (content: ChunkContent, pl: string): ChunkContent => ({
  ...content,
  topics: content.topics.map((topic, index) =>
    index === 0 ? { ...topic, body: text(pl) } : topic,
  ),
});
const withFormula = (formula: string): ChunkContent => ({
  ...elasticityReply,
  exercises: [{ ...elasticityExercise, answer: { ...elasticityExercise.answer, formula } }],
});
const FORMULA = chunksOf('Wzór: E = dQ / dP.');

const PASSED = [1, 2, 3, 4].map((gate) => ({ gate, status: 'passed' }));
const DESCRIPTIVE = PASSED.map((result) =>
  result.gate === 2 ? { gate: 2, status: 'not-required' } : result,
);

describe('descriptive material', () => {
  it.each([
    ['a presentation', documentOf(readExtraction(extracted.pptx))],
    ['Markdown', documentOf(readExtraction(extracted.markdown))],
    ['a text file', documentOf(readExtraction(extracted.text))],
    ['a transcript', documentOf(pastedTranscript('[00:01] Strona ma 14 dni na odwołanie.'))],
  ])('from %s gives a map, flashcards and a glossary, and never an exercise', async (_, source) => {
    const server = await modelSaying({ ...appealReply, exercises: elasticityReply.exercises });
    const result = await run({ chunks: chunkDocument(source, chunkCharacters(CLOUD)) });
    if (result.status !== 'ok') throw new Error(JSON.stringify(result));
    expect(result.gates).toEqual(DESCRIPTIVE);
    expect(result.set.subject.mindMap.nodes).toHaveLength(3);
    expect(result.set.subject.glossary).toHaveLength(1);
    expect(result.set.subject.exercises).toEqual([]);
    expect(result.set.flashcards).toHaveLength(2);
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.body).not.toMatch(/exercise/i);
  });
});

it('turns material with a formula into exercises that pass the formula gate', async () => {
  const server = await modelSaying(elasticityReply);
  const source = documentOf(readExtraction(extracted.pdf));
  const result = await run({ chunks: chunkDocument(source, chunkCharacters(CLOUD)) });
  expect(result).toMatchObject({ status: 'ok', gates: PASSED });
  if (result.status !== 'ok') return;
  expect(result.set.subject.exercises.map(({ id }) => id)).toEqual(['price-elasticity']);
  const sent = server.requests[0]?.body ?? '';
  expect(sent).toContain('Wzór: E = (ΔQ / Q) / (ΔP / P)');
  expect(sent).not.toMatch(/Kowalski|example\.edu|elastycznosc\.pdf/);
});

it('asks Ollama on this computer in smaller pieces and without a key', async () => {
  const server = await modelSaying(appealReply, appealReply);
  const settings: ProviderSettings = {
    provider: 'ollama',
    model: 'llama3.2:3b',
    baseUrl: `${server.url}/v1`,
  };
  vi.unstubAllGlobals();
  expect([chunkCharacters(CLOUD), chunkCharacters(settings)]).toEqual([12_000, 4_000]);
  const readKey = vi.fn(async () => null);
  const chunks = chunksOf('Strona ma prawo do odwołania. '.repeat(200), chunkCharacters(settings));
  const result = await run({ settings, chunks }, { readKey, isOnline: () => false });
  expect(result).toMatchObject({ status: 'ok', gates: DESCRIPTIVE });
  expect(server.requests.map(({ url }) => url)).toEqual(Array(2).fill('/v1/chat/completions'));
  expect(readKey).not.toHaveBeenCalled();
});

describe('a reply that is not right', () => {
  it('is read when only its wrapping is wrong', async () => {
    const wrapped = `<think>{</think>\`\`\`json\n${JSON.stringify(appealReply).slice(0, -1)},}\n\`\`\``;
    const server = await modelSaying(wrapped);
    expect(await run({})).toMatchObject({ status: 'ok' });
    expect(server.requests).toHaveLength(1);
  });

  it('is corrected by the model, which sees its answer and every problem', async () => {
    const { terms: _, ...broken } = appealReply;
    const server = await modelSaying(broken, 'Sorry!', appealReply);
    expect(await run({})).toMatchObject({ status: 'ok' });
    const [first, second, third] = server.requests;
    expect(server.requests).toHaveLength(3);
    if (!first || !second || !third) return;
    expect(messagesOf(second).slice(0, 2)).toEqual(messagesOf(first));
    expect(messagesOf(second)[2]).toEqual({ role: 'assistant', content: JSON.stringify(broken) });
    expect(lastOf(second)).toContain('- terms: is missing');
    expect(messagesOf(third).map(({ role }) => role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
    ]);
    expect(messagesOf(third)[2]?.content).toBe('Sorry!');
  });

  it('ends the run after two corrections', async () => {
    const server = await modelSaying('No.', '{}', { ...appealReply, terms: 'none' }, appealReply);
    expect(await run({})).toEqual({
      status: 'unusable-reply',
      problems: [{ path: 'terms', code: 'wrong-type' }],
      done: [],
    });
    expect(server.requests).toHaveLength(3);
  });

  it('that was cut off is asked for again, shorter and without the long answer', async () => {
    const cut = says(JSON.stringify(appealReply).slice(0, 900), 'length');
    const server = await modelSaying(cut, appealReply);
    expect(await run({})).toMatchObject({ status: 'ok' });
    const [first, second] = server.requests;
    if (!first || !second) throw new Error('expected two requests');
    expect(messagesOf(second)).toHaveLength(2);
    expect(lastOf(second).startsWith(lastOf(first))).toBe(true);
    expect(lastOf(second)).toContain('cut off');
  });

  it('that is always cut off ends the run with that reason', async () => {
    const server = await modelSaying(...Array(4).fill(says('{"subject": {', 'length')));
    expect(await run({})).toMatchObject({
      status: 'unusable-reply',
      problems: [{ path: '', code: 'cut-off' }],
    });
    expect(server.requests).toHaveLength(3);
  });

  it('loses a key of anybody before it is read, sent back or kept', async () => {
    const token = 'ghp_T3stOnlyCl4ss1cJjKkLlMmNnOoPpQqRrSs';
    const { terms: _, ...broken } = withBody(appealReply, `Token: ${token}`);
    const server = await modelSaying(broken, withBody(appealReply, `Token: ${token}`));
    const result = await run({});
    if (result.status !== 'ok') throw new Error(JSON.stringify(result));
    expect(result.set.subject.topics[0]?.body.pl).toBe('Token: [REDACTED]');
    expect(server.requests).toHaveLength(2);
    expect(JSON.stringify([result, server.requests])).not.toContain('T3stOnly');
  });

  it('does not show private data in the report', async () => {
    const field = { ...appealReply, 'jan.testowy@example.com': 1 };
    await modelSaying(field, field, field);
    const result = await run({});
    expect(result.status).toBe('unusable-reply');
    expect(JSON.stringify(result)).not.toContain('testowy');
  });
});

describe('a set that breaks a rule', () => {
  const source = Array.from({ length: 30 }, (_, index) => `słowo${index}`).join(' ');

  it.each<[string, number, string, ChunkContent, string]>([
    [
      'a lecturer',
      3,
      'lecturer',
      withBody(appealReply, 'Tak mówi dr Jan Testowy.'),
      'topics/appeal body.pl: personal data must not appear (lecturer: dr J*** T***)',
    ],
    [
      'an e-mail address',
      3,
      'email',
      withBody(appealReply, 'Pytania: jan.testowy@example.com'),
      'topics/appeal body.pl: personal data must not appear (email: j***@***)',
    ],
    [
      'an embedded file',
      4,
      'embedded-file',
      withBody(appealReply, 'data:image/png;base64,iVBORw0KGgo'),
      'topics/appeal body.pl: only plain text may appear (embedded-file)',
    ],
    [
      'a formula that fails',
      2,
      'division-by-zero',
      withFormula('dq / (dp - 5)'),
      'exercises/price-elasticity answer.formula: the formula must work for every value of its parameters (division-by-zero: dq = 5, dp = 5)',
    ],
    [
      'a parameter that never ends its range',
      1,
      'step-misses-max',
      {
        ...elasticityReply,
        exercises: [
          {
            ...elasticityExercise,
            parameters: elasticityExercise.parameters.map((item) => ({ ...item, step: 7 })),
          },
        ],
      },
      'exercises/price-elasticity parameters[0].step: breaks the rules of the shape (step-misses-max)',
    ],
  ])('with %s is blocked by gate %i after two corrections', async (_, gate, code, bad, line) => {
    const server = await modelSaying(bad, bad, bad, appealReply);
    const result = await run({ chunks: FORMULA });
    if (result.status !== 'blocked') throw new Error(JSON.stringify(result));
    expect(server.requests).toHaveLength(3);
    expect(lastOf(server.requests[1])).toContain(`- ${line}`);
    expect(new Set(result.findings.map((finding) => finding.gate))).toEqual(new Set([gate]));
    expect(result.findings.map((finding) => finding.code)).toContain(code);
    expect(result.gates).toContainEqual({ gate, status: 'failed' });
    expect(result.copied).toEqual([]);
    expect(result.set.subject.topics.length).toBeGreaterThan(0);
    expect(result.done).toHaveLength(1);
  });

  it('with a copied passage is blocked although every gate passes', async () => {
    const copy = withBody(appealReply, `Otóż ${source}.`);
    const server = await modelSaying(copy, copy, copy);
    const result = await run({ chunks: chunksOf(source) });
    expect(result).toMatchObject({
      status: 'blocked',
      gates: DESCRIPTIVE,
      findings: [],
      copied: [{ path: 'topics[0].body.pl', text: source }],
    });
    expect(lastOf(server.requests[1])).toContain('topics[0].body.pl: copied from the material');
  });

  it('is fine once the model corrects it', async () => {
    await modelSaying(withBody(appealReply, 'Tak mówi dr Jan Testowy.'), appealReply);
    expect(await run({})).toMatchObject({ status: 'ok' });
  });

  it('keeps the best answer when a correction makes it worse', async () => {
    const bad = withBody(appealReply, 'Tak mówi dr Jan Testowy.');
    const worse = withBody(appealReply, 'Mówi dr Jan Testowy, jan.testowy@example.com');
    await modelSaying(bad, worse, 'Sorry!');
    const result = await run({});
    if (result.status !== 'blocked') throw new Error(JSON.stringify(result));
    expect(result.findings.map(({ code }) => code)).toEqual(['lecturer']);
  });

  it('does not make the model correct the chunks after it', async () => {
    const bad = withBody(appealReply, 'Tak mówi dr Jan Testowy.');
    const server = await modelSaying(bad, bad, bad, elasticityReply);
    const chunks = [...chunksOf('Strona ma 14 dni.'), ...FORMULA];
    const result = await run({ chunks });
    expect(server.requests).toHaveLength(4);
    expect(result).toMatchObject({ status: 'blocked', findings: [{ code: 'lecturer' }] });
    expect(result.done).toHaveLength(2);
  });
});

describe('a run over many chunks', () => {
  const chunks = [...chunksOf('Strona ma 14 dni.'), ...FORMULA, ...chunksOf('Koniec.')];
  const last = { ...appealReply, topics: [], flashcards: [], terms: [] };
  const limited: MockAnswer = { status: 429, body: '{"error": {"message": "slow down"}}' };

  it('goes on after a rate limit without asking again for what is finished', async () => {
    const whole = await modelSaying(appealReply, elasticityReply, last);
    const expected = await run({ chunks, takenSubjectIds: ['administrative-procedure'] });
    expect(whole.requests).toHaveLength(3);

    const before = await modelSaying(appealReply, elasticityReply, limited);
    const failed = await run({ chunks });
    expect(failed).toMatchObject({ status: 'ai', code: 'rate-limited', httpStatus: 429 });
    expect(failed.done).toHaveLength(2);
    expect(before.requests).toHaveLength(3);

    const after = await modelSaying(last);
    const saved = JSON.parse(JSON.stringify(failed.done));
    const taken = ['administrative-procedure'];
    expect(await run({ chunks, done: saved, takenSubjectIds: taken })).toEqual(expected);
    expect(after.requests.map(({ body }) => body)).toEqual([whole.requests[2]?.body]);
    expect(expected).toMatchObject({
      status: 'ok',
      set: { subject: { id: 'administrative-procedure-2' } },
    });
  });

  it('refuses finished chunks of other material', async () => {
    await modelSaying(appealReply);
    const { done } = await run({});
    await expect(run({ chunks: FORMULA, done })).rejects.toThrow(RangeError);
    await expect(run({ chunks: [] })).rejects.toThrow(RangeError);
  });

  it('tells the model about earlier topics and reports progress', async () => {
    const server = await modelSaying(appealReply, elasticityReply, last);
    const onProgress = vi.fn();
    await run({ chunks, onProgress });
    expect(lastOf(server.requests[0])).not.toContain('Topics that exist');
    expect(lastOf(server.requests[1])).toContain('- appeal (parent: none): Appeal');
    expect(lastOf(server.requests[2])).toContain('- elasticity (parent: none): Price elasticity');
    expect(onProgress.mock.calls.map(([progress]) => progress)).toEqual(
      [0, 1, 2, 3].map((finished) => ({ finished, total: 3 })),
    );
  });

  it('asks the keychain once', async () => {
    await modelSaying(appealReply, elasticityReply, last);
    const readKey = vi.fn(async () => new ApiKeySecret(KEY));
    await run({ chunks }, { readKey });
    expect(readKey.mock.calls).toEqual([['openai']]);
  });
});

describe('a provider that fails', () => {
  it.each<[string, MockAnswer, object]>([
    ['refuses the key', { status: 401, body: '{}' }, { code: 'rejected-key', httpStatus: 401 }],
    ['sends HTML', { body: '<html>' }, { code: 'bad-response', httpStatus: 200 }],
    ['has a problem', { status: 503, body: '' }, { code: 'provider-error', httpStatus: 503 }],
  ])('and %s ends the run with a code', async (_name, answer, expected) => {
    await modelSaying(answer);
    expect(await run({})).toEqual({ status: 'ai', ...expected, done: [] });
  });

  it('is not asked when the student is offline, has no key or cancels', async () => {
    const server = await modelSaying(appealReply);
    const cancelled = AbortSignal.abort();
    expect(await run({}, { isOnline: () => false })).toMatchObject({ code: 'offline' });
    expect(await run({}, { readKey: async () => null })).toMatchObject({ code: 'missing-key' });
    expect(await run({ signal: cancelled })).toMatchObject({ code: 'cancelled' });
    const locked = { readKey: async () => Promise.reject(new Error('locked')) };
    expect(await run({}, locked)).toMatchObject({ code: 'keychain' });
    expect(server.requests).toEqual([]);
  });
});
