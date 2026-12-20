import { describe, expect, it } from 'vitest';
import { sampleSubject } from '../../testing/sample-subject';
import type { Subject, Topic } from '../knowledge/subject';
import { buildPrompt } from './build-prompt';
import type { TutorMessage, TutorRequest, TutorThread } from './thread';

const sourceRef = { type: 'own-words', note: 'Written for tests.' } as const;
const topic = (id: string, pl: string, en: string, ...glossaryIds: readonly string[]): Topic => ({
  id,
  title: { pl, en },
  summary: { pl, en },
  body: { pl: `Treść ${id}.`, en: `Body of ${id}.` },
  glossaryIds,
  sourceRef,
});
const subject: Subject = {
  ...sampleSubject('micro'),
  title: { pl: 'Mikroekonomia', en: 'Microeconomics' },
  topics: [
    topic('supply-and-demand', 'Popyt i podaż', 'Supply and demand'),
    topic('consumer-choice', 'Wybór konsumenta', 'Consumer choice'),
    topic('costs-and-profit', 'Koszty i zysk', 'Costs and profit', 'marginal-cost'),
  ],
  glossary: [
    {
      id: 'marginal-cost',
      term: { pl: 'koszt krańcowy', en: 'marginal cost' },
      definition: { pl: 'Koszt kolejnej sztuki.', en: 'Cost of one more unit.' },
      sourceRef,
    },
  ],
};

type Line = string | Exclude<TutorRequest, 'question'>;
const BUTTONS = ['simpler', 'example', 'analogy'] as const;

/** A line is a button, a tutor message when it starts with `T:`, or else a typed question. */
function threadOf(lines: readonly Line[], topicId: string | null = null): TutorThread {
  const messages = lines.map((line, index): TutorMessage => {
    const sentAt = index + 1;
    if (line.startsWith('T:')) return { role: 'tutor', request: null, text: line, sentAt };
    const request = BUTTONS.find((button) => button === line);
    return request === undefined
      ? { role: 'student', request: 'question', text: line, sentAt }
      : { role: 'student', request, text: '', sentAt };
  });
  const pinned = topicId === null ? null : { topicId, pinnedAt: 100 };
  return { id: 't', subjectId: 'micro', startedAt: 0, topic: pinned, messages, quizzes: [] };
}

const systemFor = (thread: TutorThread, locale: 'pl' | 'en' = 'pl') =>
  buildPrompt(subject, thread, locale).system;
const messagesFor = (...lines: readonly Line[]) =>
  buildPrompt(subject, threadOf(lines), 'pl').messages;

describe('system text', () => {
  it('names the answer language and the subject in that language', () => {
    const thread = threadOf(['Co to jest zysk?']);
    expect(systemFor(thread, 'pl')).toContain('in Polish');
    expect(systemFor(thread, 'pl')).toContain('Mikroekonomia');
    expect(systemFor(thread, 'en')).toContain('in English');
    expect(systemFor(thread, 'en')).toContain('Microeconomics');
  });

  it.each(['Co to jest zysk?', 'pogoda'])(
    'holds the pinned topic with its definitions and no other topic for "%s"',
    (question) => {
      const system = systemFor(threadOf([question], 'costs-and-profit'));
      expect(system).toContain('Treść costs-and-profit.');
      expect(system).toContain('koszt krańcowy: Koszt kolejnej sztuki.');
      expect(system).not.toContain('Treść supply-and-demand.');
      expect(system).not.toContain('Treść consumer-choice.');
    },
  );

  it('adds the topic of a question that leaves the pinned topic', () => {
    const thread = threadOf(
      ['Co to jest popyt?', 'T: a', 'A koszt krańcowy?'],
      'supply-and-demand',
    );
    expect(systemFor(thread)).toContain('Treść supply-and-demand.');
    expect(systemFor(thread)).toContain('koszt krańcowy: Koszt kolejnej sztuki.');
    expect(systemFor(thread)).not.toContain('Treść consumer-choice.');
  });

  it.each([null, 'dropped-topic'])('holds the best topics when %j is pinned', (topicId) => {
    const system = systemFor(threadOf(['Jaki jest koszt?'], topicId));
    expect(system).toContain('Treść costs-and-profit.');
    expect(system).toContain('Treść supply-and-demand.');
    expect(system).not.toContain('Treść consumer-choice.');
  });

  it('lists every topic id with its title and asks for the topic line', () => {
    const system = systemFor(threadOf(['Co to jest zysk?'], 'costs-and-profit'));
    expect(system).toContain('- supply-and-demand: Popyt i podaż');
    expect(system).toContain('- consumer-choice: Wybór konsumenta');
    expect(system).toContain('- costs-and-profit: Koszty i zysk');
    expect(system).toContain('`topic: <id>`');
    expect(system).toContain('`topic: none`');
  });

  it('asks to say when the knowledge base does not cover the question', () => {
    expect(systemFor(threadOf(['pogoda']))).toMatch(/does not cover the question, say so/);
  });
});

describe('messages', () => {
  it('sends a typed question as it is', () => {
    expect(messagesFor('Co to jest zysk?')).toEqual([{ role: 'user', text: 'Co to jest zysk?' }]);
  });

  it.each([
    ['simpler', [/everyday words/, /short sentences/, /no new terms/, /one short question/]],
    ['example', [/one concrete example with numbers/, /numbered steps/, /tied to the topic/]],
    ['analogy', [/one analogy from everyday life/, /part by part/, /stops being true/]],
  ] as const)('turns the button %s into its instructions', (button, rules) => {
    const messages = messagesFor('Co to jest zysk?', 'T: Nadwyżka.', button);
    const last = messages.at(-1);
    expect(messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'user']);
    expect(last?.text).toContain('"Co to jest zysk?"');
    for (const rule of rules) expect(last?.text).toMatch(rule);
  });

  it('names the question with content when the last one only asked to repeat', () => {
    const last = messagesFor('Co to jest zysk?', 'T: a', 'wyjaśnij jeszcze raz', 'T: b', 'simpler');
    expect(last.at(-1)?.text).toContain('"Co to jest zysk?"');
  });

  it('names the question also when it is older than the messages that are sent', () => {
    const rounds = Array.from({ length: 7 }, () => ['T: a', 'simpler'] as const).flat();
    const messages = messagesFor('Co to jest zysk?', ...rounds);
    expect(messages.map(({ text }) => text)).not.toContain('Co to jest zysk?');
    expect(messages.at(-1)?.text).toContain('"Co to jest zysk?"');
  });

  it('joins neighbours of one role, so that the roles take turns', () => {
    expect(messagesFor('zysk', 'popyt', 'T: a', 'T: b', 'podaż')).toEqual([
      { role: 'user', text: 'zysk\n\npopyt' },
      { role: 'assistant', text: 'T: a\n\nT: b' },
      { role: 'user', text: 'podaż' },
    ]);
  });

  it('sends the last 12 messages and starts with the student', () => {
    const pairs = [1, 2, 3, 4, 5, 6, 7].flatMap((number) => [`Q${number}`, `T:${number}`]);
    const texts = messagesFor(...pairs, 'Q8').map(({ text }) => text);
    expect(texts).toHaveLength(11);
    expect(texts[0]).toBe('Q3');
    expect(texts.at(-1)).toBe('Q8');
    expect(messagesFor(...pairs.slice(0, 11), 'Q7')).toHaveLength(11);
  });

  it('never sends an API key', () => {
    const key = 'sk-sentinel0123456789abcdef';
    const prompt = buildPrompt(subject, threadOf([`zysk ${key}`, `T: ${key}`, 'simpler']), 'pl');
    expect(JSON.stringify(prompt)).not.toContain(key);
    expect(prompt.messages.at(-1)?.text).toContain('"zysk [REDACTED]"');
  });
});
