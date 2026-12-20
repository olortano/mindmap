import { describe, expect, it } from 'vitest';
import { sampleSubject } from '../../testing/sample-subject';
import {
  type CivilDate,
  type Moment,
  parseCivilDate,
  parseClockTime,
} from '../calendar/civil-date';
import type { Subject, Topic } from '../knowledge/subject';
import { type CardProgress, recordReview } from '../progress/card-progress';
import { createEntry, type EntryDraft, type OrganizerEntry, type StudyCheck } from './entry';
import { assessmentsOf, outlookOf, planDay, type StudyTask } from './plan';

const day = (text: string): CivilDate => {
  const date = parseCivilDate(text);
  if (date === null) throw new Error(`Not a day: ${text}`);
  return date;
};
const hour = (text: string) => {
  const time = parseClockTime(text);
  if (time === null) throw new Error(`Not a time: ${text}`);
  return time;
};

const today = day('2026-12-20');
const now: Moment = { date: today, time: hour('12:00') };

function subjectWith(id: string, topicIds: readonly string[]): Subject {
  const base = sampleSubject(id);
  const topics = topicIds.flatMap((topicId) =>
    base.topics.map((topic): Topic => ({ ...topic, id: topicId })),
  );
  return { ...base, topics };
}

const micro = subjectWith('micro', ['demand', 'supply', 'elasticity']);
const stats = subjectWith('stats', ['mean', 'variance']);
const subjects = [micro, stats];

function known(subjectId: string, topicId: string, mastery: number): CardProgress {
  const card = { subjectId, cardId: `topic:${topicId}` };
  return { ...recordReview(card, null, 'good', 0), mastery };
}

function entry(id: string, draft: Partial<EntryDraft> = {}): OrganizerEntry {
  const usual = { subjectId: null, kind: 'exam', note: '', time: null, weight: 100 } as const;
  return createEntry({ ...usual, date: day('2026-12-27'), ...draft }, id, 0);
}

function plan(
  entries: readonly OrganizerEntry[],
  progress: readonly CardProgress[] = [],
  checks: readonly StudyCheck[] = [],
): readonly StudyTask[] {
  return planDay(assessmentsOf(entries, subjects, progress, now), progress, checks, today);
}

const idsOf = (tasks: readonly StudyTask[]) => tasks.map(({ id }) => id);

describe('assessmentsOf', () => {
  it('takes the mean mastery of the topics, 0 for one never reviewed', () => {
    const progress = [
      known('micro', 'demand', 0.9),
      known('micro', 'supply', 0.6),
      known('stats', 'elasticity', 1),
    ];
    const [assessment] = assessmentsOf(
      [entry('a', { subjectId: 'micro' })],
      subjects,
      progress,
      now,
    );
    expect(assessment).toMatchObject({ subject: micro, daysLeft: 7 });
    expect(assessment?.mastery).toBeCloseTo(0.5, 12);
    expect(assessment?.risk).toEqual({ tier: 'medium', segments: 4 });
  });

  it.each([null, 'removed-subject'])('assumes a need of 0.5 for the subject %s', (subjectId) => {
    const [assessment] = assessmentsOf([entry('a', { subjectId })], subjects, [], now);
    expect(assessment).toMatchObject({
      subject: null,
      mastery: null,
      risk: { tier: 'medium', segments: 4 },
    });
  });

  it('has a mastery of 0 for a subject without topics', () => {
    const empty = subjectWith('empty', []);
    const [assessment] = assessmentsOf([entry('a', { subjectId: 'empty' })], [empty], [], now);
    expect(assessment?.mastery).toBe(0);
  });

  it('sorts by date, then time with no hour last, then id', () => {
    const entries = [
      entry('late', { date: day('2027-01-02') }),
      entry('whole-day', { date: day('2026-12-21') }),
      entry('b', { date: day('2026-12-21'), time: hour('10:00') }),
      entry('a', { date: day('2026-12-21'), time: hour('10:00') }),
      entry('early', { date: day('2026-12-21'), time: hour('08:00') }),
    ];
    const sorted = assessmentsOf(entries, subjects, [], now).map((item) => item.entry.id);
    expect(sorted).toEqual(['early', 'a', 'b', 'whole-day', 'late']);
  });

  it.each([
    ['yesterday', '2026-12-19', null, false, -1],
    ['an hour ago', '2026-12-20', '11:00', false, 0],
    ['a minute ago', '2026-12-20', '11:59', false, 0],
    ['right now', '2026-12-20', '12:00', true, 0],
    ['later today', '2026-12-20', '18:00', true, 0],
    ['today without an hour', '2026-12-20', null, true, 0],
    ['tomorrow, earlier in the day', '2026-12-21', '08:00', true, 1],
  ])('%s', (_, date, time, isOpen, daysLeft) => {
    const item = entry('a', { date: day(date), time: time === null ? null : hour(time) });
    const [assessment] = assessmentsOf([item], subjects, [], now);
    expect(assessment?.daysLeft).toBe(daysLeft);
    expect(assessment?.risk !== null).toBe(isOpen);
    expect(plan([item])).toHaveLength(isOpen ? 1 : 0);
  });

  it('is over once it is completed', () => {
    const completed = { ...entry('a', { subjectId: 'micro' }), isCompleted: true };
    expect(assessmentsOf([completed], subjects, [], now)[0]?.risk).toBeNull();
    expect(plan([completed])).toEqual([]);
  });
});

describe('planDay', () => {
  it('orders topics of different entries by urgency × weight × need', () => {
    const entries = [
      entry('micro-test', { subjectId: 'micro', weight: 40 }),
      entry('stats-exam', { subjectId: 'stats', weight: 60, date: day('2027-01-10') }),
      entry('essay', { weight: 80 }),
    ];
    const progress = [
      known('micro', 'demand', 0.5),
      known('micro', 'supply', 0.9),
      known('stats', 'mean', 0.2),
    ];
    const tasks = plan(entries, progress);
    expect(idsOf(tasks)).toEqual(['entry:essay', 'topic:micro/elasticity', 'topic:stats/variance']);
    expect(tasks.map(({ priority }) => priority)).toEqual([
      expect.closeTo((1 / 2) * 0.8 * 0.5, 12),
      expect.closeTo((1 / 2) * 0.4 * 1, 12),
      expect.closeTo((1 / 4) * 0.6 * 1, 12),
    ]);
  });

  it('reorders when the mastery of one topic changes', () => {
    const entries = [entry('a', { subjectId: 'micro', weight: 60 })];
    const others = [known('micro', 'supply', 0.4), known('micro', 'elasticity', 0.6)];
    const before = plan(entries, [known('micro', 'demand', 0.2), ...others]);
    expect(before.map(({ id, priority }) => [id, priority])).toEqual([
      ['topic:micro/demand', expect.closeTo((1 / 2) * 0.6 * 0.8, 12)],
      ['topic:micro/supply', expect.closeTo((1 / 2) * 0.6 * 0.6, 12)],
      ['topic:micro/elasticity', expect.closeTo((1 / 2) * 0.6 * 0.4, 12)],
    ]);
    const after = plan(entries, [known('micro', 'demand', 0.9), ...others]);
    expect(after.map(({ id, priority }) => [id, priority])).toEqual([
      ['topic:micro/supply', expect.closeTo((1 / 2) * 0.6 * 0.6, 12)],
      ['topic:micro/elasticity', expect.closeTo((1 / 2) * 0.6 * 0.4, 12)],
      ['topic:micro/demand', expect.closeTo((1 / 2) * 0.6 * 0.1, 12)],
    ]);
  });

  it('plans a topic once, for the entry that needs it most', () => {
    const near = entry('near', { subjectId: 'stats', weight: 40 });
    const far = entry('far', { subjectId: 'stats', date: day('2027-01-10') });
    const tasks = plan([near, far]);
    expect(idsOf(tasks)).toEqual(['topic:stats/mean', 'topic:stats/variance']);
    expect(tasks.map(({ assessment }) => assessment.entry.id)).toEqual(['far', 'far']);
  });

  it('settles equal priorities by date, time, order of topics and id', () => {
    const soon = entry('z', { weight: 50 });
    const later = entry('a', { weight: 100, date: day('2027-01-10') });
    expect(idsOf(plan([later, soon]))).toEqual(['entry:z', 'entry:a']);

    const wholeDay = entry('a');
    const morning = entry('c', { time: hour('09:00') });
    const alsoMorning = entry('b', { time: hour('09:00') });
    expect(idsOf(plan([wholeDay, morning, alsoMorning]))).toEqual([
      'entry:b',
      'entry:c',
      'entry:a',
    ]);

    expect(idsOf(plan([entry('a', { subjectId: 'micro' })]))).toEqual([
      'topic:micro/demand',
      'topic:micro/supply',
      'topic:micro/elasticity',
    ]);
  });

  it('gives the same plan for any order of entries and progress', () => {
    const entries = [
      entry('a', { subjectId: 'stats' }),
      entry('b', { subjectId: 'stats' }),
      entry('c', { subjectId: 'micro' }),
      entry('d'),
    ];
    const progress = [known('micro', 'demand', 0.3), known('stats', 'mean', 0.3)];
    const expected = plan(entries, progress);
    expect(expected).toHaveLength(3);
    for (const [first, second, third, fourth] of [
      [3, 2, 1, 0],
      [1, 0, 3, 2],
      [2, 3, 0, 1],
    ] as const) {
      const shuffled = [first, second, third, fourth].flatMap((index) => entries[index] ?? []);
      expect(plan(shuffled, [...progress].reverse())).toEqual(expected);
    }
  });

  it('says what to do and why', () => {
    const inThreeWeeks = day('2027-01-10');
    const entries = [entry('a', { subjectId: 'micro', date: inThreeWeeks })];
    expect(
      plan(entries, [known('micro', 'demand', 0.5), known('micro', 'supply', 0.95)]),
    ).toMatchObject([
      { id: 'topic:micro/elasticity', activity: 'learn', reason: 'planned' },
      { id: 'topic:micro/demand', activity: 'recall', reason: 'weak' },
      { id: 'topic:micro/supply', activity: 'recall', reason: 'planned' },
    ]);
    expect(plan([entry('a', { subjectId: 'stats' })], [known('stats', 'mean', 0.5)])).toMatchObject(
      [
        { id: 'topic:stats/variance', activity: 'learn', reason: 'urgent' },
        { id: 'topic:stats/mean', activity: 'recall', reason: 'weak' },
      ],
    );
    expect(plan([entry('a'), entry('b', { date: day('2026-12-26') })])).toMatchObject([
      { id: 'entry:b', topic: null, activity: 'prepare', reason: 'urgent' },
      { id: 'entry:a', topic: null, activity: 'prepare', reason: 'planned' },
    ]);
  });

  describe('with ticks', () => {
    const entries = ['a', 'b', 'c', 'd', 'e'].map((id) => entry(id));
    const tick = (taskId: string, on = today): StudyCheck => ({ day: on, taskId });
    const rowsOf = (checks: readonly StudyCheck[]) =>
      plan(entries, [], checks).map(({ id, isDone }) => [id, isDone]);

    it('puts ticked tasks last and fills the rest with open ones', () => {
      expect(rowsOf([])).toEqual([
        ['entry:a', false],
        ['entry:b', false],
        ['entry:c', false],
      ]);
      expect(rowsOf([tick('entry:a')])).toEqual([
        ['entry:b', false],
        ['entry:c', false],
        ['entry:a', true],
      ]);
      expect(rowsOf([tick('entry:e'), tick('entry:a'), tick('entry:b')])).toEqual([
        ['entry:a', true],
        ['entry:b', true],
        ['entry:e', true],
      ]);
    });

    it('never shows more than three', () => {
      expect(rowsOf(['a', 'b', 'c', 'd'].map((id) => tick(`entry:${id}`)))).toHaveLength(3);
    });

    it('ignores ticks of other days and of tasks that are gone', () => {
      const ignored = [tick('entry:a', day('2026-12-19')), tick('entry:gone')];
      expect(rowsOf(ignored)).toEqual(rowsOf([]));
    });
  });
});

describe('outlookOf', () => {
  it('adds one good review to each open topic of the first assessment', () => {
    const progress = [known('stats', 'mean', 0.2)];
    const tasks = plan([entry('a', { subjectId: 'stats' }), entry('b', { weight: 1 })], progress);
    expect(idsOf(tasks)).toEqual(['topic:stats/variance', 'topic:stats/mean', 'entry:b']);
    const outlook = outlookOf(tasks, progress);
    expect(outlook?.assessment.entry.id).toBe('a');
    expect(outlook?.mastery).toBeCloseTo(0.6, 10);
    expect(outlook?.risk).toEqual({ tier: 'medium', segments: 4 });
  });

  it('leaves out ticked tasks, other entries and topics outside the plan', () => {
    const entries = [
      entry('a', { subjectId: 'micro' }),
      entry('b', { subjectId: 'stats', weight: 10 }),
    ];
    const progress = [known('micro', 'supply', 0.3)];
    const checks = [{ day: today, taskId: 'topic:micro/demand' }];
    const outlook = outlookOf(plan(entries, progress, checks), progress);
    expect(outlook?.assessment.entry.id).toBe('a');
    const [demand, supply, elasticity] = [0, 0.27 / 0.41 + (0.14 / 0.41) * 0.15, 0.6];
    expect(outlook?.mastery).toBeCloseTo((demand + supply + elasticity) / 3, 12);
  });

  it('is null when no open task has a topic', () => {
    expect(outlookOf([], [])).toBeNull();
    expect(outlookOf(plan([entry('a')]), [])).toBeNull();
    const checks = ['mean', 'variance'].map((id) => ({ day: today, taskId: `topic:stats/${id}` }));
    expect(outlookOf(plan([entry('a', { subjectId: 'stats' })], [], checks), [])).toBeNull();
  });
});
