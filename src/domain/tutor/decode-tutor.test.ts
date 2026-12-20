import { describe, expect, it } from 'vitest';
import { decode } from '../decoding/decoder';
import { tutorData } from './decode-tutor';
import type { TutorData } from './thread';

const THREAD_ID = '0b9f3c52-6d1e-4c8a-9f07-2a5d8e41c3b6';
const OTHER_ID = 'c41d7e90-15ab-4f32-8b6e-97f0a2d35e18';
const MAX_TIMESTAMP = 253_402_300_799_999;

const sample = (): TutorData => ({
  provider: { provider: 'ollama', model: 'llama3.2:3b', baseUrl: 'http://localhost:11434/v1' },
  threads: [
    {
      id: THREAD_ID,
      subjectId: 'physics',
      startedAt: 10,
      topic: { topicId: 'motion', pinnedAt: 12 },
      messages: [
        { role: 'student', request: 'question', text: 'Czym jest prędkość? 🚗', sentAt: 10 },
        { role: 'tutor', request: null, text: 'To…', sentAt: 11 },
        { role: 'student', request: 'simpler', text: '', sentAt: 12 },
      ],
      quizzes: [
        {
          askedAt: 13,
          questions: [
            { termId: 'path', optionIds: ['speed', 'path'], chosenId: 'speed' },
            { termId: 'speed', optionIds: ['speed', 'path', 'time', 'mass'], chosenId: null },
          ],
        },
        { askedAt: 14, questions: [{ termId: 'a', optionIds: ['a', 'b'], chosenId: 'a' }] },
      ],
    },
    { id: OTHER_ID, subjectId: 'physics', startedAt: 10, topic: null, messages: [], quizzes: [] },
  ],
});

/** Applies `edits` (path to new value, undefined deletes) to valid data. */
function decodeAfter(edits: Record<string, unknown>) {
  const data = JSON.parse(JSON.stringify(sample()));
  for (const [path, value] of Object.entries(edits)) {
    const keys = path.split('.');
    const last = keys.pop() ?? '';
    const parent = keys.reduce((node, key) => node[key], data);
    if (value === undefined) delete parent[last];
    else parent[last] = value;
  }
  return decode(tutorData, data);
}

function problemsAfter(edits: Record<string, unknown>) {
  const result = decodeAfter(edits);
  return result.ok ? [] : result.problems.map(({ path, code }) => `${path} ${code}`);
}

const THREAD = 'threads[0]';
const QUESTION = 'threads[0].quizzes[0].questions[0]';

describe('tutorData', () => {
  it('reads every field', () => {
    expect(decodeAfter({})).toEqual({ ok: true, value: sample() });
    expect(decode(tutorData, { provider: null, threads: [] })).toEqual({
      ok: true,
      value: { provider: null, threads: [] },
    });
  });

  it.each<[string, unknown]>([
    ['provider', { provider: 'anthropic', model: 'claude-opus-5-5', baseUrl: null }],
    ['threads.0.subjectId', 'a'.repeat(64)],
    ['threads.0.startedAt', 0],
    ['threads.0.startedAt', MAX_TIMESTAMP],
    ['threads.0.topic.pinnedAt', 0],
    ['threads.0.messages.0.sentAt', MAX_TIMESTAMP],
    // Order is up to SQLite, and a message may share its time with a quiz.
    ['threads.0.messages.0.sentAt', 13],
    ['threads.0.messages.2.request', 'example'],
    ['threads.0.messages.2.request', 'analogy'],
    ['threads.0.messages.0.text', ' '],
    ['threads.0.quizzes.0.askedAt', 15],
    ['threads.0.quizzes.0.questions.0.chosenId', null],
    ['threads.0.quizzes.0.questions.0.chosenId', 'path'],
    ['threads.0.quizzes.0.questions.0.optionIds', ['path', 'speed', 'time']],
    ['threads.0.quizzes.0.questions.0.termId', 'speed'],
    ['threads.1.messages', sample().threads[0]?.messages],
  ])('accepts %s as %j', (path, value) => {
    expect(problemsAfter({ [path]: value })).toEqual([]);
  });

  it.each<[string, unknown, string]>([
    ['provider', undefined, 'provider missing'],
    ['provider.apiKey', 'secret', 'provider.apiKey unknown-field'],
    ['provider.baseUrl', null, 'provider.baseUrl bad-format'],
    ['provider.baseUrl', 'http://example.com/v1', 'provider.baseUrl bad-format'],
    ['provider.provider', 'skynet', 'provider.provider out-of-range'],
    ['threads', undefined, 'threads missing'],
    ['apiKey', 'secret', 'apiKey unknown-field'],
    ['threads.0.apiKey', 'secret', `${THREAD}.apiKey unknown-field`],
    ['threads.1.id', THREAD_ID, 'threads[1].id duplicate'],
    ['threads.0.id', THREAD_ID.toUpperCase(), `${THREAD}.id bad-format`],
    ['threads.0.id', `${THREAD_ID}0`, `${THREAD}.id bad-format`],
    ['threads.0.id', 'thread-1', `${THREAD}.id bad-format`],
    ['threads.0.subjectId', 'Physics', `${THREAD}.subjectId bad-format`],
    ['threads.0.subjectId', 'a'.repeat(65), `${THREAD}.subjectId bad-format`],
    ['threads.0.subjectId', null, `${THREAD}.subjectId wrong-type`],
    ['threads.0.startedAt', -1, `${THREAD}.startedAt out-of-range`],
    ['threads.0.startedAt', MAX_TIMESTAMP + 1, `${THREAD}.startedAt out-of-range`],
    ['threads.0.startedAt', 0.5, `${THREAD}.startedAt wrong-type`],
    ['threads.0.topic', undefined, `${THREAD}.topic missing`],
    ['threads.0.topic.topicId', 'a b', `${THREAD}.topic.topicId bad-format`],
    ['threads.0.topic.topicId', null, `${THREAD}.topic.topicId wrong-type`],
    ['threads.0.topic.pinnedAt', null, `${THREAD}.topic.pinnedAt wrong-type`],
    ['threads.0.topic.pinnedAt', -1, `${THREAD}.topic.pinnedAt out-of-range`],
    ['threads.0.messages.0.role', 'system', `${THREAD}.messages[0].role out-of-range`],
    ['threads.0.messages.0.request', null, `${THREAD}.messages[0].request missing`],
    ['threads.0.messages.0.request', 'poem', `${THREAD}.messages[0].request out-of-range`],
    ['threads.0.messages.0.request', 'simpler', `${THREAD}.messages[0].text bad-format`],
    ['threads.0.messages.0.text', '', `${THREAD}.messages[0].text bad-format`],
    ['threads.0.messages.0.text', '\ud800', `${THREAD}.messages[0].text bad-format`],
    ['threads.0.messages.1.request', 'question', `${THREAD}.messages[1].request out-of-range`],
    ['threads.0.messages.1.text', '', `${THREAD}.messages[1].text bad-format`],
    ['threads.0.messages.2.text', 'Prościej', `${THREAD}.messages[2].text bad-format`],
    ['threads.0.messages.1.sentAt', 10, `${THREAD}.messages[1].sentAt duplicate`],
    ['threads.0.messages.1.sentAt', -1, `${THREAD}.messages[1].sentAt out-of-range`],
    ['threads.0.messages.1.sentAt', 1e16, `${THREAD}.messages[1].sentAt out-of-range`],
    ['threads.0.quizzes.1.askedAt', 13, `${THREAD}.quizzes[1].askedAt duplicate`],
    ['threads.0.quizzes.1.askedAt', -1, `${THREAD}.quizzes[1].askedAt out-of-range`],
    ['threads.0.quizzes.0.questions', [], `${THREAD}.quizzes[0].questions out-of-range`],
    ['threads.0.quizzes.0.questions.0.termId', 'time', `${QUESTION}.termId out-of-range`],
    ['threads.0.quizzes.0.questions.0.termId', 'Path', `${QUESTION}.termId bad-format`],
    ['threads.0.quizzes.0.questions.0.chosenId', 'time', `${QUESTION}.chosenId out-of-range`],
    ['threads.0.quizzes.0.questions.0.chosenId', undefined, `${QUESTION}.chosenId missing`],
    [
      'threads.0.quizzes.0.questions.0.optionIds',
      ['speed', 'path', 'speed'],
      `${QUESTION}.optionIds[2] duplicate`,
    ],
    [
      'threads.0.quizzes.0.questions.0.optionIds',
      ['speed', 'path', 'a', 'b', 'c'],
      `${QUESTION}.optionIds out-of-range`,
    ],
    [
      'threads.0.quizzes.0.questions.0.optionIds.0',
      'Speed!',
      `${QUESTION}.optionIds[0] bad-format`,
    ],
  ])('names the path when %s is %j', (path, value, expected) => {
    expect(problemsAfter({ [path]: value })).toEqual([expected]);
  });

  it('refuses a quiz question with one option', () => {
    const only = { termId: 'path', optionIds: ['path'], chosenId: null };
    expect(problemsAfter({ 'threads.0.quizzes.0.questions.0': only })).toEqual([
      `${QUESTION}.optionIds out-of-range`,
    ]);
  });

  it('takes API keys out of messages of both roles', () => {
    const key = `sk-ant-api03-${'Ab1'.repeat(12)}`;
    const result = decodeAfter({
      'threads.0.messages.0.text': `Klucz ${key}, proszę`,
      'threads.0.messages.1.text': key,
    });
    if (!result.ok) throw new Error('expected valid data');
    expect(result.value.threads[0]?.messages.map(({ text }) => text)).toEqual([
      'Klucz [REDACTED], proszę',
      '[REDACTED]',
      '',
    ]);
  });
});
