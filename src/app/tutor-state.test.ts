import { describe, expect, it } from 'vitest';
import type { Subject } from '../domain/knowledge/subject';
import { LOCAL_BASE_URLS, type ProviderSettings } from '../domain/tutor/provider';
import type { Quiz, TutorMessage, TutorThread } from '../domain/tutor/thread';
import { starterSubjects } from '../kb/starter-subjects';
import {
  currentThread,
  type Exchange,
  formAccount,
  IDLE,
  pendingMessage,
  professorMood,
  quizOf,
  settingsOf,
  startTutor,
  type TutorAction,
  type TutorScreen,
  topicChips,
  tutorStatus,
  updateTutor,
  withTutorChanges,
} from './tutor-state';

function statistics(): Subject {
  const subject = starterSubjects().find(({ id }) => id === 'statistics');
  if (subject === undefined) throw new Error('Expected the starter subject');
  return subject;
}

const OPENAI: ProviderSettings = { provider: 'openai', model: 'some-model', baseUrl: null };
const OLLAMA: ProviderSettings = {
  provider: 'ollama',
  model: 'llama3',
  baseUrl: LOCAL_BASE_URLS.ollama,
};

const student = (text: string, sentAt: number): TutorMessage => ({
  role: 'student',
  request: 'question',
  text,
  sentAt,
});
const tutor = (text: string, sentAt: number): TutorMessage => ({
  role: 'tutor',
  request: null,
  text,
  sentAt,
});

function threadOf(
  messages: readonly TutorMessage[],
  extra: Partial<TutorThread> = {},
): TutorThread {
  return {
    id: 'thread-1',
    subjectId: 'statistics',
    startedAt: 1,
    topic: null,
    messages,
    quizzes: [],
    ...extra,
  };
}

const quiz = (askedAt: number, chosen: readonly (string | null)[]): Quiz => ({
  askedAt,
  questions: chosen.map((chosenId) => ({
    termId: 'median',
    optionIds: ['median', 'variance'],
    chosenId,
  })),
});

const run = (screen: TutorScreen, ...actions: TutorAction[]) => actions.reduce(updateTutor, screen);
const failed = (failure: 'pasted-key' | 'timeout'): TutorAction => ({
  type: 'exchange',
  exchange: { step: 'failed', failure },
});

describe('the composer', () => {
  it('keeps a refused question, and clears a pasted-key warning once the text changes', () => {
    const refused = run(startTutor(OPENAI), { type: 'type', draft: 'key?' }, failed('pasted-key'));
    expect(refused).toMatchObject({ draft: 'key?', exchange: { failure: 'pasted-key' } });
    expect(run(refused, { type: 'type', draft: 'ke' })).toMatchObject({
      draft: 'ke',
      exchange: IDLE,
    });
    const timedOut = run(refused, failed('timeout'), { type: 'type', draft: 'k' });
    expect(timedOut.exchange).toEqual({ step: 'failed', failure: 'timeout' });
  });

  it('empties once the question is saved', () => {
    expect(run(startTutor(null), { type: 'type', draft: 'Why?' }, { type: 'sent' }).draft).toBe('');
  });
});

describe('glossary definitions', () => {
  const median = { sentAt: 20, termId: 'median' };

  it('opens one at a time, and the same term closes it', () => {
    const open = run(startTutor(null), { type: 'open-term', term: median });
    expect(open.term).toEqual(median);
    const other = run(open, { type: 'open-term', term: { sentAt: 40, termId: 'median' } });
    expect(other.term).toEqual({ sentAt: 40, termId: 'median' });
    expect(run(open, { type: 'open-term', term: median }).term).toBeNull();
    expect(run(open, { type: 'close-term' }).term).toBeNull();
  });

  it('closes when the provider view opens', () => {
    const open = run(startTutor(null), { type: 'open-term', term: median });
    expect(run(open, { type: 'show', view: 'provider' })).toMatchObject({
      view: 'provider',
      term: null,
    });
  });
});

describe('the provider form', () => {
  it('starts from the saved provider, or from Ollama where it listens', () => {
    expect(startTutor(OPENAI).form).toEqual({
      provider: 'openai',
      model: 'some-model',
      baseUrl: '',
    });
    expect(startTutor(null).form).toEqual({
      provider: 'ollama',
      model: '',
      baseUrl: 'http://localhost:11434/v1',
    });
  });

  it('fills in a local app, guesses no model, and brings back what was saved', () => {
    const choose = (provider: 'openai' | 'ollama' | 'lm-studio' | 'custom') => ({
      type: 'choose-provider' as const,
      provider,
      saved: OLLAMA,
    });
    const screen = startTutor(OLLAMA);
    expect(run(screen, choose('lm-studio')).form).toEqual({
      provider: 'lm-studio',
      model: '',
      baseUrl: 'http://localhost:1234/v1',
    });
    expect(run(screen, choose('custom')).form).toEqual({
      provider: 'custom',
      model: '',
      baseUrl: '',
    });
    expect(run(screen, choose('openai'), choose('ollama')).form).toEqual(startTutor(OLLAMA).form);
  });

  it('reads valid settings and names the fields that are not', () => {
    expect(settingsOf({ provider: 'openai', model: ' gpt ', baseUrl: 'ignored' })).toEqual({
      ok: true,
      settings: { provider: 'openai', model: 'gpt', baseUrl: null },
    });
    expect(
      settingsOf({ provider: 'custom', model: 'm', baseUrl: 'http://127.0.0.1:8080/v1/' }),
    ).toEqual({
      ok: true,
      settings: { provider: 'custom', model: 'm', baseUrl: 'http://127.0.0.1:8080/v1' },
    });
    expect(settingsOf({ provider: 'openai', model: 'two words', baseUrl: '' })).toEqual({
      ok: false,
      fields: ['model'],
    });
    expect(settingsOf({ provider: 'custom', model: '', baseUrl: 'http://example.com/v1' })).toEqual(
      { ok: false, fields: ['model', 'baseUrl'] },
    );
  });

  it('names the keychain account of the form while it is typed', () => {
    const form = (provider: 'openai' | 'ollama' | 'custom', baseUrl = '') => ({
      provider,
      model: '',
      baseUrl,
    });
    expect(formAccount(form('openai'))).toBe('openai');
    expect(formAccount(form('ollama', LOCAL_BASE_URLS.ollama))).toBeNull();
    expect(formAccount(form('custom', 'http://127.0.0.1:8080/v1'))).toBe(
      'custom:http://127.0.0.1:8080',
    );
    expect(formAccount(form('custom', 'http://127.0.0'))).toBeNull();
  });
});

describe('status', () => {
  const checked = (account: string, check: 'saved' | 'missing' | 'unavailable') =>
    run(startTutor(null), { type: 'key-checked', account, check });

  it('is off without a provider, and calm without a key or a network', () => {
    expect(tutorStatus(null, startTutor(null), true)).toBe('off');
    expect(tutorStatus(OPENAI, checked('openai', 'missing'), true)).toBe('no-key');
    expect(tutorStatus(OPENAI, checked('openai', 'unavailable'), true)).toBe('no-key');
    expect(tutorStatus(OPENAI, checked('openai', 'saved'), false)).toBe('offline');
    expect(tutorStatus(OPENAI, checked('openai', 'saved'), true)).toBe('ready');
  });

  it('keeps apps on this computer ready offline, and asks no key of a custom server', () => {
    expect(tutorStatus(OLLAMA, startTutor(OLLAMA), false)).toBe('ready');
    const local: ProviderSettings = {
      provider: 'custom',
      model: 'm',
      baseUrl: 'http://127.0.0.1:8080/v1',
    };
    expect(tutorStatus(local, checked('custom:http://127.0.0.1:8080', 'missing'), false)).toBe(
      'ready',
    );
    const remote: ProviderSettings = { ...local, baseUrl: 'https://llm.example.org/v1' };
    expect(tutorStatus(remote, startTutor(remote), false)).toBe('offline');
  });

  it('waits for the keychain before it says that a key is missing', () => {
    expect(tutorStatus(OPENAI, startTutor(OPENAI), true)).toBe('ready');
  });
});

describe('the Professor', () => {
  const asking: Exchange = { step: 'asking' };
  const answered = threadOf([student('Co to mediana?', 10), tutor('Środek danych.', 20)]);
  const waiting = threadOf([student('Co to mediana?', 10)]);

  it('waits, explains, quizzes and praises', () => {
    expect(professorMood(null, IDLE, 'ready')).toBe('neutral');
    expect(professorMood(waiting, IDLE, 'ready')).toBe('neutral');
    expect(professorMood(waiting, asking, 'ready')).toBe('explaining');
    expect(professorMood(answered, IDLE, 'ready')).toBe('explaining');
    const quizzing = { ...answered, quizzes: [quiz(30, [null])] };
    expect(professorMood(quizzing, IDLE, 'ready')).toBe('quiz_challenging');
    const repeated = { ...answered, messages: [...answered.messages, student('Mediana?', 30)] };
    const done = { ...repeated, quizzes: [quiz(40, ['median'])] };
    expect(professorMood(done, IDLE, 'ready')).toBe('encouraging');
  });

  it('stays neutral after a failure or while the Tutor is not ready, but a quiz goes on', () => {
    const timeout: Exchange = { step: 'failed', failure: 'timeout' };
    expect(professorMood(answered, timeout, 'ready')).toBe('neutral');
    expect(professorMood(answered, IDLE, 'offline')).toBe('neutral');
    const quizzing = { ...answered, quizzes: [quiz(30, [null])] };
    expect(professorMood(quizzing, IDLE, 'off')).toBe('quiz_challenging');
  });
});

describe('topic chips', () => {
  const subject = statistics();

  it('show nothing before the first answer', () => {
    expect(topicChips(subject, null, 'pl')).toBeNull();
    expect(topicChips(subject, threadOf([student('Co to jest mediana?', 10)]), 'pl')).toBeNull();
  });

  it('offer up to three topics while none is pinned, the best match first', () => {
    const thread = threadOf([student('Co to jest mediana?', 10), tutor('Środek.', 20)]);
    const chips = topicChips(subject, thread, 'pl');
    expect(chips?.kind).toBe('fallback');
    expect(chips?.topicIds).toHaveLength(3);
    expect(chips?.topicIds[0]).toBe('descriptive-statistics');
  });

  it('switch to related topics once one is pinned, without the pinned one', () => {
    const thread = threadOf([student('Co to jest mediana?', 10), tutor('Środek.', 20)], {
      topic: { topicId: 'descriptive-statistics', pinnedAt: 21 },
    });
    const chips = topicChips(subject, thread, 'pl');
    expect(chips?.kind).toBe('related');
    expect(chips?.topicIds).toHaveLength(3);
    expect(chips?.topicIds).not.toContain('descriptive-statistics');
  });
});

describe('threads', () => {
  it('goes on with the latest thread of the subject', () => {
    const older = threadOf([], { id: 'a', startedAt: 1 });
    const newer = threadOf([], { id: 'b', startedAt: 5 });
    const elsewhere = threadOf([], { id: 'c', startedAt: 9, subjectId: 'microeconomics' });
    const data = { provider: null, threads: [newer, older, elsewhere] };
    expect(currentThread(data, 'statistics')?.id).toBe('b');
    expect(currentThread(data, 'physics')).toBeNull();
  });

  it('applies saved changes, and starts a thread only once', () => {
    const thread = threadOf([], { id: 'a' });
    const message = student('Co to jest mediana?', 10);
    const data = withTutorChanges({ provider: null, threads: [] }, [
      { type: 'start-thread', thread },
      { type: 'add-message', threadId: 'a', message },
      { type: 'start-thread', thread },
    ]);
    expect(data.threads).toEqual([thread]);
    const added = withTutorChanges({ provider: null, threads: [thread] }, [
      { type: 'add-message', threadId: 'a', message },
    ]);
    expect(added.threads[0]?.messages).toEqual([message]);
  });

  it('finds the question that still waits for an answer', () => {
    expect(pendingMessage(null)).toBeNull();
    expect(pendingMessage(threadOf([student('Q', 10)]))?.text).toBe('Q');
    expect(pendingMessage(threadOf([student('Q', 10), tutor('A', 20)]))).toBeNull();
    const quizzed = threadOf([student('Q', 10)], { quizzes: [quiz(20, [null])] });
    expect(pendingMessage(quizzed)).toBeNull();
  });

  it('shows the latest quiz until something is said after it', () => {
    const base = [student('Q', 10), tutor('A', 20)];
    expect(quizOf(threadOf(base, { quizzes: [quiz(30, ['median', null])] }))?.position).toBe(1);
    expect(quizOf(threadOf(base, { quizzes: [quiz(30, ['median'])] }))?.position).toBe('done');
    const after = [...base, student('Next', 40)];
    expect(quizOf(threadOf(after, { quizzes: [quiz(30, ['median'])] }))).toBeNull();
  });
});
