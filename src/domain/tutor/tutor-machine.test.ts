import { describe, expect, it } from 'vitest';
import { sampleSubject } from '../../testing/sample-subject';
import { seededRandom } from '../../testing/seeded-random';
import type { GlossaryTerm, Subject, Topic } from '../knowledge/subject';
import { recordReview } from '../progress/card-progress';
import type { TutorRequest, TutorThread } from './thread';
import {
  activeQuiz,
  advanceTutor,
  applyTutorChange,
  startThread,
  type TutorContext,
  type TutorEvent,
  type TutorStep,
} from './tutor-machine';

const sourceRef = { type: 'own-words', note: 'Written for tests.' } as const;
const term = (id: string, pl: string, en: string): GlossaryTerm => ({
  id,
  term: { pl, en },
  definition: { pl: `Definicja: ${id}`, en: `Definition: ${id}` },
  sourceRef,
});
const topic = (id: string, pl: string, en: string, ...glossaryIds: readonly string[]): Topic => ({
  id,
  title: { pl, en },
  summary: { pl, en },
  body: { pl, en },
  glossaryIds,
  sourceRef,
});
const micro: Subject = {
  ...sampleSubject('micro'),
  topics: [
    topic('market', 'Popyt i podaż', 'Supply and demand', 'demand', 'shortage'),
    topic('choice', 'Wybór konsumenta', 'Consumer choice', 'budget-line'),
    topic('costs', 'Koszty i zysk', 'Costs and profit', 'marginal-cost', 'profit', 'break-even'),
    topic('trade', 'Handel', 'Trade'),
  ],
  glossary: [
    term('demand', 'popyt', 'demand'),
    term('shortage', 'niedobór', 'shortage'),
    term('budget-line', 'linia budżetu', 'budget line'),
    term('marginal-cost', 'koszt krańcowy', 'marginal cost'),
    term('profit', 'zysk ekonomiczny', 'economic profit'),
    term('break-even', 'próg rentowności', 'break-even point'),
  ],
};

const NOW = 1000;
const context = (changes: Partial<TutorContext> = {}): TutorContext => ({
  subject: micro,
  locale: 'pl',
  now: NOW,
  random: seededRandom(7),
  ...changes,
});
const ask = (text: string): TutorEvent => ({ type: 'ask', request: 'question', text });
const press = (request: Exclude<TutorRequest, 'question'>): TutorEvent => ({
  type: 'ask',
  request,
  text: '',
});
const reply = (text: string): TutorEvent => ({ type: 'reply', text });
const choose = (topicId: string): TutorEvent => ({ type: 'choose-topic', topicId });
const answer = (position: number, chosenId: string): TutorEvent => ({
  type: 'answer-quiz',
  position,
  chosenId,
});

const COST = 'Co to jest koszt krańcowy?';
const LECTURE = reply('topic: costs\n\nTo koszt kolejnej sztuki.');

const empty = startThread('t', 'micro', 0);

/** Plays all events and returns the last step. */
function play(events: readonly TutorEvent[], changes: Partial<TutorContext> = {}): TutorStep {
  const start: TutorStep = {
    thread: empty,
    changes: [],
    next: { type: 'wait' },
    candidate: null,
  };
  const shared = context(changes);
  return events.reduce((step, event) => advanceTutor(step.thread, event, shared), start);
}
const typesOf = ({ changes }: TutorStep) => changes.map(({ type }) => type);

function expectNothing(step: TutorStep, before: TutorThread) {
  expect(step.changes).toEqual([]);
  expect(step.thread).toEqual(before);
  expect(step.candidate).toBeNull();
}

/** Answers the questions left in the quiz, all of them right. */
function finishQuiz(thread: TutorThread): TutorThread {
  const questions = activeQuiz(thread)?.questions ?? [];
  return questions.reduce(
    (current, { termId }, position) =>
      advanceTutor(current, answer(position, termId), context()).thread,
    thread,
  );
}

describe('a typed question', () => {
  it('is saved and sent to the model', () => {
    const step = play([ask(`  ${COST}\n`)]);
    expect(step.changes).toEqual([
      {
        type: 'add-message',
        threadId: 't',
        message: { role: 'student', request: 'question', text: COST, sentAt: NOW },
      },
    ]);
    expect(step.next).toEqual({ type: 'ask-model' });
  });

  it('comes after the start of the thread also when the clock was set back', () => {
    const late = startThread('t', 'micro', NOW);
    const { thread } = advanceTutor(late, ask(COST), context({ now: NOW - 500 }));
    expect(thread.messages[0]?.sentAt).toBe(NOW + 1);
  });

  it('changes nothing when it has only spaces', () => {
    const step = play([ask(' \n\t')]);
    expectNothing(step, empty);
    expect(step.next).toEqual({ type: 'wait' });
  });

  it('is sent again without a second copy after a failed request', () => {
    const failed = play([ask(COST)]).thread;
    const step = advanceTutor(failed, ask(COST), context());
    expectNothing(step, failed);
    expect(step.next).toEqual({ type: 'ask-model' });
  });

  it('is saved next to a different one that got no answer', () => {
    const step = play([ask(COST), ask('Co to jest popyt?')]);
    expect(step.thread.messages).toHaveLength(2);
    expect(step.next).toEqual({ type: 'ask-model' });
  });
});

describe('a reply', () => {
  it('is saved without its topic line and pins the topic', () => {
    const step = play([ask(COST), LECTURE]);
    expect(step.changes).toEqual([
      {
        type: 'add-message',
        threadId: 't',
        message: {
          role: 'tutor',
          request: null,
          text: 'To koszt kolejnej sztuki.',
          sentAt: NOW + 1,
        },
      },
      { type: 'pin-topic', threadId: 't', topic: { topicId: 'costs', pinnedAt: NOW + 2 } },
    ]);
    expect(step.next).toEqual({ type: 'wait' });
  });

  it('moves the pin to another topic and leaves the same one alone', () => {
    const first = [ask(COST), LECTURE, ask('Co to jest popyt?')];
    expect(play([...first, reply('topic: market\nx')]).thread.topic?.topicId).toBe('market');
    expect(typesOf(play([...first, reply('topic: costs\nx')]))).toEqual(['add-message']);
  });

  it.each(['Bez tematu.', 'topic: none\nBez tematu.', 'topic: weather\nBez tematu.'])(
    'offers topics and keeps the old pin after %j',
    (text) => {
      const fresh = play([ask('Co to jest popyt?'), reply(text)]);
      expect(fresh.next).toEqual({
        type: 'show-topics',
        topicIds: ['market', 'choice', 'costs'],
      });
      expect(fresh.thread.topic).toBeNull();

      const pinned = play([ask(COST), LECTURE, ask('Co z linią budżetu?'), reply(text)]);
      expect(pinned.next).toEqual({
        type: 'show-topics',
        topicIds: ['choice', 'market', 'costs'],
      });
      expect(pinned.thread.topic?.topicId).toBe('costs');
      expect(pinned.thread.messages.at(-1)?.text).toBe('Bez tematu.');
    },
  );

  it.each(['', '  \n', 'topic: costs\n'])('changes nothing when it is empty: %j', (text) => {
    const asked = play([ask(COST)]).thread;
    const step = advanceTutor(asked, reply(text), context());
    expectNothing(step, asked);
    expect(step.next).toEqual({ type: 'wait' });
  });

  it('changes nothing when no question waits for it', () => {
    expectNothing(play([LECTURE]), empty);
    const answered = play([ask(COST), LECTURE]).thread;
    expectNothing(advanceTutor(answered, LECTURE, context()), answered);
    const quizzed = play([ask(COST), LECTURE, ask(COST)]).thread;
    expectNothing(advanceTutor(quizzed, LECTURE, context()), quizzed);
  });

  it('offers nothing in a subject without topics', () => {
    const step = play([ask(COST), reply('Hm.')], { subject: { ...micro, topics: [] } });
    expect(step.next).toEqual({ type: 'wait' });
  });
});

describe('choosing a topic', () => {
  it('pins it', () => {
    const step = play([ask(COST), reply('Hm.'), choose('costs')]);
    expect(typesOf(step)).toEqual(['pin-topic']);
    expect(step.thread.topic).toEqual({ topicId: 'costs', pinnedAt: NOW + 2 });
    expect(step.next).toEqual({ type: 'wait' });
  });

  it('changes nothing for an unknown topic', () => {
    expectNothing(play([choose('weather')]), empty);
  });
});

describe('a repeated question', () => {
  it('starts a quiz and is saved before it', () => {
    const step = play([ask(COST), LECTURE, ask(COST)]);
    expect(typesOf(step)).toEqual(['add-message', 'start-quiz']);
    expect(step.next).toEqual({ type: 'show-quiz', position: 0 });
    const quiz = activeQuiz(step.thread);
    expect(quiz?.questions.map(({ termId }) => termId)).toEqual([
      'marginal-cost',
      'profit',
      'break-even',
    ]);
    for (const { termId, optionIds } of quiz?.questions ?? []) {
      expect(optionIds).toContain(termId);
      expect(new Set(optionIds).size).toBe(4);
    }
  });

  it.each([
    ['pl', 'Co to jest koszt krańcowy?', 'wyjaśnij mi proszę jeszcze raz KOSZTY KRAŃCOWE!'],
    ['pl', 'Co to jest koszt krańcowy?', 'krańcowy koszt'],
    ['pl', 'Co to jest koszt krańcowy?', 'Nadal nie rozumiem kosztu krancowego'],
    ['pl', 'Co to jest koszt krańcowy?', 'wyjaśnij jeszcze raz'],
    ['pl', 'Co to jest koszt krańcowy?', 'nie rozumiem'],
    ['en', 'What is marginal cost?', 'Please explain marginal costs again'],
    ['en', 'What is marginal cost?', "I still don't understand the marginal cost"],
    ['en', 'What is marginal cost?', 'explain again'],
    ['pl', 'Policz zysk 5 - 3', 'policz zysk 5 - 3 jeszcze raz'],
  ] as const)('in %s "%s" is repeated by "%s"', (locale, first, second) => {
    const step = play([ask(first), LECTURE, ask(second)], { locale });
    expect(step.next).toEqual({ type: 'show-quiz', position: 0 });
  });

  it.each([
    ['pl', 'Co to jest koszt krańcowy?', 'Co to jest koszt krańcowy produkcji?'],
    ['pl', 'Co to jest koszt krańcowy?', 'Co to jest koszt?'],
    ['pl', 'Co to jest koszt krańcowy?', 'Dlaczego koszt krańcowy?'],
    ['pl', 'Czy koszt krańcowy rośnie?', 'Czy koszt krańcowy nie rośnie?'],
    ['pl', 'Policz zysk 5 - 3', 'Policz zysk 3 - 5'],
    ['pl', 'Ile to 6 : 3?', 'Ile to 6 - 3?'],
    ['pl', 'Ile to 2 · 3?', 'Ile to 2 : 3?'],
    ['pl', 'Czy zysk > 0?', 'Czy zysk < 0?'],
    ['en', 'What is marginal cost?', 'Why is marginal cost rising?'],
    ['en', 'What is marginal cost?', 'What is marginal cost not?'],
  ] as const)('in %s "%s" is not repeated by "%s"', (locale, first, second) => {
    const step = play([ask(first), LECTURE, ask(second)], { locale });
    expect(typesOf(step)).toEqual(['add-message']);
    expect(step.next).toEqual({ type: 'ask-model' });
  });

  it.each([
    ['pl', 'Dziękuję!'],
    ['pl', 'Ok, rozumiem, dzięki'],
    ['pl', 'Hej'],
    ['en', 'Thank you'],
    ['en', 'Ok, I understand, thanks!'],
  ] as const)('is not "%s" "%s", not even said twice', (locale, text) => {
    const start = [ask(locale === 'pl' ? COST : 'What is marginal cost?'), LECTURE, ask(text)];
    expect(play(start, { locale }).next.type).toBe('ask-model');
    expect(play([...start, reply('x'), ask(text)], { locale }).next.type).toBe('ask-model');
    const after = [...start, reply('x'), ask(locale === 'pl' ? 'nie rozumiem' : 'explain again')];
    expect(play(after, { locale }).next.type).toBe('show-quiz');
  });

  it('starts the quiz also when the app closed right after the question was saved', () => {
    const before = play([ask(COST), LECTURE]).thread;
    const [saved] = advanceTutor(before, ask(COST), context()).changes;
    if (saved === undefined) throw new Error('expected a saved question');
    const step = advanceTutor(applyTutorChange(before, saved), ask(COST), context());
    expect(typesOf(step)).toEqual(['start-quiz']);
    expect(step.next).toEqual({ type: 'show-quiz', position: 0 });
  });

  it('asks about the topic of that question when a later one has moved the pin', () => {
    const profit = ask('Kiedy firma ma zysk?');
    const other = [ask('Co to jest popyt?'), reply('topic: market\nx')];
    const termsOf = (events: readonly TutorEvent[]) =>
      activeQuiz(play(events).thread)?.questions.map(({ termId }) => termId);
    const costs = ['marginal-cost', 'profit', 'break-even'];
    expect(termsOf([profit, LECTURE, profit])).toEqual(costs);
    expect(termsOf([profit, reply('topic: market\nx'), profit])).toEqual(['demand', 'shortage']);
    expect(termsOf([profit, LECTURE, ...other, profit])).toEqual(costs);
    const unknown = ask('pogoda');
    expect(termsOf([unknown, LECTURE, unknown])).toEqual(costs);
    expect(termsOf([unknown, LECTURE, ...other, unknown])).toEqual(['demand', 'shortage']);
  });

  it('is found behind other questions', () => {
    const step = play([ask(COST), LECTURE, ask('popyt'), reply('x'), ask(COST)]);
    expect(step.next.type).toBe('show-quiz');
  });

  it('does not count before it was answered', () => {
    expect(play([ask(COST), ask('popyt'), ask(COST)]).next.type).toBe('ask-model');
  });

  it('asks about the failed question after "nie rozumiem", not about an older one', () => {
    const step = play([ask(COST), LECTURE, ask('Co to jest popyt?'), ask('nie rozumiem')]);
    expect(step.next.type).toBe('ask-model');
  });

  it('"dlaczego?" belongs to the question before it', () => {
    const why = ask('Dlaczego?');
    expect(play([ask(COST), LECTURE, why]).next.type).toBe('ask-model');
    const events = [ask(COST), LECTURE, why, reply('x')];
    expect(play([...events, ask('Co to jest popyt?'), reply('x'), why]).next.type).toBe(
      'ask-model',
    );
    expect(play([...events, why]).next.type).toBe('show-quiz');
  });

  it('uses the best topic when none is pinned', () => {
    const question = ask('Opisz wybór konsumenta');
    const step = play([question, reply('x'), question]);
    expect(activeQuiz(step.thread)?.questions.map(({ termId }) => termId)).toEqual(['budget-line']);
  });

  it('goes to the model when the glossary cannot make a quiz', () => {
    const off = ask('Jaka jest pogoda?');
    const noTerm = play([off, reply('x'), off]);
    expect(typesOf(noTerm)).toEqual(['add-message']);
    expect(noTerm.next).toEqual({ type: 'ask-model' });

    const subject = { ...micro, glossary: micro.glossary.slice(3, 4) };
    const oneTerm = play([ask(COST), LECTURE, ask(COST)], { subject });
    expect(typesOf(oneTerm)).toEqual(['add-message']);
    expect(oneTerm.next).toEqual({ type: 'ask-model' });
  });
});

describe('during a quiz', () => {
  const quizzed = play([ask(COST), LECTURE, ask(COST)]).thread;

  it.each([COST, 'koszty krańcowe', 'nie rozumiem'])('"%s" shows the same quiz', (text) => {
    const step = advanceTutor(quizzed, ask(text), context());
    expectNothing(step, quizzed);
    expect(step.next).toEqual({ type: 'show-quiz', position: 0 });
  });

  it('another question or a button leaves it and gets an answer', () => {
    for (const event of [ask('Co to jest popyt?'), press('simpler')]) {
      const step = advanceTutor(quizzed, event, context());
      expect(typesOf(step)).toEqual(['add-message']);
      expect(step.next).toEqual({ type: 'ask-model' });
      expect(activeQuiz(step.thread)).toBeNull();
    }
  });

  it('choosing a topic keeps the quiz open', () => {
    const step = advanceTutor(quizzed, choose('market'), context());
    expect(step.thread.topic?.topicId).toBe('market');
    expect(step.next).toEqual({ type: 'show-quiz', position: 0 });
  });

  it('the same question gets a lecture when the knowledge base has dropped a term', () => {
    const subject = { ...micro, glossary: micro.glossary.slice(0, 3) };
    const step = advanceTutor(quizzed, ask(COST), context({ subject }));
    expect(step.next).toEqual({ type: 'ask-model' });
  });
});

describe('after a quiz', () => {
  const quizzed = play([ask(COST), LECTURE, ask(COST)]).thread;
  const advance = (thread: TutorThread, ...events: readonly TutorEvent[]) =>
    events.map((event) => {
      const step = advanceTutor(thread, event, context());
      thread = step.thread;
      return step.next.type;
    });

  it('a finished one is followed by a lecture, and only then by the next quiz', () => {
    expect(advance(finishQuiz(quizzed), ask(COST), ask(COST), LECTURE, ask(COST))).toEqual([
      'ask-model',
      'ask-model',
      'wait',
      'show-quiz',
    ]);
  });

  it('a left one is followed by a lecture, and only then by the next quiz', () => {
    const events = [ask('popyt'), reply('topic: costs\nx'), ask(COST), LECTURE, ask(COST)];
    expect(advance(quizzed, ...events)).toEqual([
      'ask-model',
      'wait',
      'ask-model',
      'wait',
      'show-quiz',
    ]);
  });

  it('saves the question again, because the quiz answered the first copy', () => {
    const step = advanceTutor(finishQuiz(quizzed), ask(COST), context());
    expect(typesOf(step)).toEqual(['add-message']);
  });
});

describe('answering a quiz', () => {
  const quizzed = play([ask(COST), LECTURE, ask(COST)]).thread;

  it('goes through the questions and then waits', () => {
    let step = advanceTutor(quizzed, answer(0, 'marginal-cost'), context());
    expect(step.changes).toEqual([
      {
        type: 'answer-quiz',
        threadId: 't',
        askedAt: quizzed.quizzes[0]?.askedAt,
        position: 0,
        chosenId: 'marginal-cost',
      },
    ]);
    expect(step.next).toEqual({ type: 'show-quiz', position: 1 });
    step = advanceTutor(step.thread, answer(1, 'profit'), context());
    expect(step.next).toEqual({ type: 'show-quiz', position: 2 });
    step = advanceTutor(step.thread, answer(2, 'break-even'), context());
    expect(step.next).toEqual({ type: 'wait' });
    expect(step.candidate).toBeNull();
    expect(activeQuiz(step.thread)).toBeNull();
  });

  it('turns a wrong answer into a card to review again', () => {
    const { candidate } = advanceTutor(quizzed, answer(0, 'profit'), context());
    expect(candidate).toEqual({
      subjectId: 'micro',
      cardId: 'term:marginal-cost',
      rating: 'again',
    });
    if (candidate === null) return;
    expect(recordReview(candidate, null, candidate.rating, NOW)).toMatchObject({
      subjectId: 'micro',
      cardId: 'term:marginal-cost',
      reviewCount: 1,
    });
  });

  it('gives no card for a right answer', () => {
    expect(advanceTutor(quizzed, answer(0, 'marginal-cost'), context()).candidate).toBeNull();
  });

  it('a double click does not answer the next question', () => {
    const click = answer(0, 'marginal-cost');
    const { thread } = advanceTutor(quizzed, click, context());
    expect(activeQuiz(thread)?.questions[1]?.optionIds).toContain('marginal-cost');
    expectNothing(advanceTutor(thread, click, context()), thread);
  });

  it('changes nothing for an option that is not offered or without a quiz', () => {
    const step = advanceTutor(quizzed, answer(0, 'weather'), context());
    expectNothing(step, quizzed);
    expect(step.next).toEqual({ type: 'show-quiz', position: 0 });
    const finished = finishQuiz(quizzed);
    expectNothing(advanceTutor(finished, answer(0, 'profit'), context()), finished);
  });

  it('keeps the first answer', () => {
    const askedAt = quizzed.quizzes[0]?.askedAt ?? 0;
    const save = (thread: TutorThread, chosenId: string) =>
      applyTutorChange(thread, {
        type: 'answer-quiz',
        threadId: 't',
        askedAt,
        position: 0,
        chosenId,
      });
    const once = save(quizzed, 'profit');
    expect(once.quizzes[0]?.questions[0]?.chosenId).toBe('profit');
    expect(save(once, 'marginal-cost')).toEqual(once);
  });
});

describe('a style button', () => {
  it('does nothing before the first answer', () => {
    expectNothing(play([press('analogy')]), empty);
    const asked = play([ask(COST)]).thread;
    expectNothing(advanceTutor(asked, press('analogy'), context()), asked);
  });

  it('saves an empty message and never starts a quiz', () => {
    const step = play([ask(COST), LECTURE, press('simpler'), reply('x'), press('simpler')]);
    expect(step.changes).toMatchObject([{ message: { request: 'simpler', text: '' } }]);
    expect(step.next).toEqual({ type: 'ask-model' });
  });

  it('is sent again without a second copy after a failed request', () => {
    const failed = play([ask(COST), LECTURE, press('example')]).thread;
    const again = advanceTutor(failed, press('example'), context());
    expectNothing(again, failed);
    expect(again.next).toEqual({ type: 'ask-model' });
    expect(typesOf(advanceTutor(failed, press('simpler'), context()))).toEqual(['add-message']);
  });
});

it('keeps API keys of the student and of the model out of every change', () => {
  const key = 'sk-sentinel0123456789abcdef';
  const step = play([ask(`popyt ${key}`), reply(`topic: market\nTwój klucz to ${key}`)]);
  expect(step.thread.messages.map(({ text }) => text)).toEqual([
    'popyt [REDACTED]',
    'Twój klucz to [REDACTED]',
  ]);
});

describe('any conversation', () => {
  const EVENTS = [
    ...[COST, 'koszty krańcowe', 'Co to jest popyt?', 'nie rozumiem', ' '].map(ask),
    ...[press('simpler'), press('example'), LECTURE, LECTURE, reply('Hm.'), reply('')],
    ...[choose('market'), choose('weather')],
    ...[0, 1, 2].flatMap((position) =>
      ['marginal-cost', 'profit', 'demand', 'shortage', 'break-even'].map((id) =>
        answer(position, id),
      ),
    ),
  ];

  /** The clock jumps forwards and backwards. */
  function randomRun(seed: number): readonly TutorStep[] {
    const random = seededRandom(seed);
    let thread = empty;
    return Array.from({ length: 60 }, () => {
      const event = EVENTS[Math.floor(random() * EVENTS.length)] ?? LECTURE;
      const now = Math.floor(random() * 5000);
      const step = advanceTutor(thread, event, context({ now, random }));
      thread = step.thread;
      return step;
    });
  }
  const seeds = Array.from({ length: 40 }, (_, seed) => seed);

  it('is the same again for the same input', () => {
    for (const seed of seeds) expect(randomRun(seed)).toEqual(randomRun(seed));
  });

  it('can be rebuilt from its saved changes', () => {
    for (const seed of seeds) {
      const steps = randomRun(seed);
      const saved = steps.flatMap(({ changes }) => changes);
      expect(saved.reduce(applyTutorChange, empty)).toEqual(steps.at(-1)?.thread);
    }
  });

  it('has times that only grow, and quizzes', () => {
    const quizzes = seeds.map((seed) => {
      const times = randomRun(seed).flatMap(({ changes }) =>
        changes.flatMap((change) => {
          if (change.type === 'add-message') return change.message.sentAt;
          if (change.type === 'pin-topic') return change.topic.pinnedAt;
          return change.type === 'start-quiz' ? change.quiz.askedAt : [];
        }),
      );
      expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
      expect(times[0]).toBeGreaterThan(empty.startedAt);
      return randomRun(seed).at(-1)?.thread.quizzes.length ?? 0;
    });
    expect(Math.max(...quizzes)).toBeGreaterThan(1);
  });
});
