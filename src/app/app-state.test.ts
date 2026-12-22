import { describe, expect, it } from 'vitest';
import { termCardId } from '../domain/cards/cards';
import { recordAnswer } from '../domain/exercises/attempt';
import { drawTask } from '../domain/exercises/task';
import type { Rating } from '../domain/fsrs/fsrs-state';
import type { StudySubject } from '../domain/kb-intake/study-set';
import type { Topic } from '../domain/knowledge/subject';
import { createEntry, EMPTY_ORGANIZER, type StudyCheck } from '../domain/organizer/entry';
import { progressOf, recordReview } from '../domain/progress/card-progress';
import type { ImportPreview, Snapshot } from '../domain/snapshot/snapshot';
import type { ProviderSettings } from '../domain/tutor/provider';
import { EMPTY_TUTOR } from '../domain/tutor/thread';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { draftOf } from '../testing/sample-intake-draft';
import { appealReply, sampleStudySet, studySubject } from '../testing/sample-study-set';
import { sampleSubject } from '../testing/sample-subject';
import { announcementOf } from './announcement';
import {
  type AppAction,
  type AppState,
  actionFor,
  isWriting,
  openCard,
  type ReadyState,
  updateApp,
} from './app-state';
import type { Section } from './sections';
import { matchShortcut } from './shortcuts';
import { localDate } from './when';

const NOW = Date.UTC(2026, 0, 5, 12);

const sample = studySubject();
const speed = {
  id: 'speed-is-a-ratio',
  label: { pl: 'Iloraz', en: 'A ratio' },
  parentId: 'motion',
};
const subject: StudySubject = { ...sample, mindMap: { nodes: [...sample.mindMap.nodes, speed] } };
const other = studySubject(sampleSubject('astronomy'));
const topic = subject.topics[0] as Topic;

const session = {
  database: inMemoryDatabase(),
  saved: {
    subjects: [subject, other],
    progress: [],
    attempts: [],
    organizer: EMPTY_ORGANIZER,
    tutor: EMPTY_TUTOR,
    intakeDraft: null,
    locale: null,
    theme: null,
    singleKeys: null,
  },
};
const opened = updateApp({ status: 'opening' }, { type: 'opened', session });

function run(actions: readonly AppAction[], from: AppState = opened): ReadyState {
  const state = actions.reduce(updateApp, from);
  if (state.status !== 'ready') throw new Error('Expected the app to be ready');
  return state;
}

const go = (section: Section, now = NOW): AppAction => ({ type: 'go', section, now });
const onMap = (action: Extract<AppAction, { type: 'map' }>['action']): AppAction => ({
  type: 'map',
  action,
});
const saving: AppAction = { type: 'rating', step: 'saving' };
const failed: AppAction = { type: 'rating', step: 'failed' };

function rate(state: ReadyState, rating: Rating = 'good', now = NOW): ReadyState {
  const card = openCard(state);
  if (card === null) throw new Error('Expected an open card');
  const progress = recordReview(card, null, rating, now);
  return run([saving, { type: 'reviewed', progress }], state);
}

describe('sections', () => {
  it('starts with the first subject, so that every section opens at once', () => {
    for (const section of [
      'map',
      'review',
      'tutor',
      'organizer',
      'intake',
      'glossary',
      'data',
    ] as const) {
      expect(run([go(section)]).screen.name).toBe(section);
    }
  });

  it('keeps the sections that need a subject closed without one', () => {
    const empty = updateApp(opened, {
      type: 'opened',
      session: { ...session, saved: { ...session.saved, subjects: [] } },
    });
    for (const section of ['map', 'review', 'tutor', 'glossary'] as const) {
      expect(run([go(section)], empty)).toBe(empty);
    }
    for (const section of ['organizer', 'intake', 'data'] as const) {
      expect(run([go(section)], empty).screen.name).toBe(section);
    }
  });

  it('keeps the map as it was, and starts it anew for another subject', () => {
    const before = run([go('map'), onMap({ type: 'select', nodeId: 'motion' })]);
    const after = run([go('data'), go('subjects'), { type: 'open-subject', subject }], before);
    expect(after.learning).toEqual(before.learning);
    const changed = run([{ type: 'open-subject', subject: other }], before);
    expect(changed.learning).toMatchObject({ subject: other, map: { selectedId: 'root' } });
  });
});

describe('study', () => {
  it('opens a new topic at once and asks to recall a reviewed one', () => {
    const first = run([go('map'), { type: 'read-topic', topic }]);
    expect(first.screen).toMatchObject({ name: 'study', step: 'open' });
    const again = run([{ type: 'read-topic', topic }], rate(first));
    expect(again.screen).toMatchObject({ name: 'study', step: 'recall' });
    expect(openCard(again)).toBeNull();
    expect(run([{ type: 'reveal' }], again).screen).toMatchObject({ step: 'open' });
  });

  it('returns to the map with a message once a review is saved', () => {
    const state = rate(run([go('map'), { type: 'read-topic', topic }]));
    expect(state.screen.name).toBe('map');
    expect(state.notice).toMatchObject({ type: 'reviewed', name: topic.title });
    expect(state.session.saved.progress).toMatchObject([
      { subjectId: 'physics', cardId: 'topic:motion', reviewCount: 1 },
    ]);
  });

  it('stays while a review is being saved and after saving fails', () => {
    const busy = run([go('map'), { type: 'read-topic', topic }, saving]);
    expect(isWriting(busy)).toBe(true);
    expect(run([{ type: 'back' }, go('data')], busy)).toBe(busy);
    expect(run([failed], busy).screen).toMatchObject({ name: 'study', topic, step: 'failed' });
  });
});

describe('organizer', () => {
  const exam = createEntry(
    {
      subjectId: 'astronomy',
      kind: 'exam',
      note: '',
      date: localDate(NOW + 5 * 86_400_000),
      time: null,
      weight: 60,
    },
    'exam-1',
    NOW,
  );
  const check: StudyCheck = { day: localDate(NOW), taskId: 'topic:astronomy/motion' };
  const openTask: AppAction = {
    type: 'open-task',
    subject: other,
    topic: other.topics[0] as Topic,
    check,
  };
  const type = (text: string): AppAction => ({
    type: 'organizer',
    action: { type: 'type', text, isUnderstood: false },
  });
  const addExam: AppAction[] = [
    { type: 'organizer', action: { type: 'add', entryId: exam.id } },
    { type: 'organizer-changed', change: { type: 'save-entry', entry: exam } },
  ];

  it('shows a saved change at once, and keeps it when the user has left', () => {
    const added = run([go('organizer'), ...addExam]);
    expect(added.session.saved.organizer.entries).toEqual([exam]);
    expect(added.screen).toMatchObject({ organizer: { message: { type: 'added' } } });
    const left = run([go('map'), { type: 'organizer-changed', change: { type: 'check', check } }]);
    expect(left.screen).toEqual({ name: 'map' });
    expect(left.session.saved.organizer.checks).toEqual([check]);
  });

  it('says that a change failed, also when the user has left', () => {
    const fails: AppAction = { type: 'organizer-not-changed', change: { type: 'check', check } };
    const here = run([go('organizer'), fails]);
    expect(here.screen).toMatchObject({ organizer: { message: { type: 'not-saved' } } });
    expect(here.notice).toBeNull();
    expect(run([go('organizer'), go('map'), fails]).notice).toEqual({ type: 'change-not-saved' });
  });

  it('offers to tick a rated task again when only the tick failed', () => {
    const fails: AppAction = { type: 'organizer-not-changed', change: { type: 'check', check } };
    const rated = rate(run([go('organizer'), openTask, fails]));
    expect(rated.notice).toMatchObject({ type: 'reviewed' });
    expect(rated.screen).toMatchObject({
      name: 'organizer',
      organizer: { message: { type: 'not-saved', change: { type: 'check', check } } },
    });
  });

  it('lets nobody leave while an entry is being added', () => {
    const busy = run([go('organizer'), ...addExam.slice(0, 1)]);
    expect(isWriting(busy)).toBe(true);
    expect(run([go('data')], busy)).toBe(busy);
  });

  it('opens a task in its subject and comes back to what was typed', () => {
    const start = run([go('organizer'), type('stats ex')]);
    const study = run([openTask], start);
    expect(study.screen).toMatchObject({ name: 'study', step: 'open' });
    expect(study.learning).toMatchObject({ subject: other, map: { selectedId: 'root' } });
    const back: AppAction[] = [{ type: 'back' }, go('organizer')];
    for (const action of back) {
      expect(run([action], study).screen).toMatchObject({
        name: 'organizer',
        organizer: { text: 'stats ex' },
      });
    }
  });

  it('keeps the map when the task belongs to the open subject', () => {
    const before = run([
      { type: 'open-subject', subject: other },
      onMap({ type: 'select', nodeId: 'motion' }),
      go('organizer'),
    ]);
    expect(run([openTask], before).learning).toBe(before.learning);
  });

  it('returns with a message once the task is rated', () => {
    const rated = rate(run([go('organizer'), openTask]));
    expect(rated.screen.name).toBe('organizer');
    expect(rated.notice).toMatchObject({ type: 'reviewed' });
    expect(run([type('s')], rated).notice).toBeNull();
  });

  it('reads out what was typed, then what happened to it', () => {
    const says = (state: ReadyState) => announcementOf(state, 'en', NOW);
    expect(says(run([go('organizer'), type('astronomy')]))).toBe('');
    expect(says(run([go('organizer'), type('exam tomorrow')]))).toMatch(
      /^Exam · .+ · 60% of grade$/,
    );
    const added = run([go('organizer'), ...addExam]);
    expect(says(added)).toBe('Added: Physics: Exam');
    const ticked = run([{ type: 'organizer-changed', change: { type: 'check', check } }], added);
    expect(says(ticked)).toBe('Done: Learn: Motion');
  });

  it('has no use for the keys that rate, cover or reveal', () => {
    const state = run([go('organizer')]);
    expect(openCard(state)).toBeNull();
    for (const type of ['cover', 'focus', 'reveal', 'hint', 'back'] as const) {
      const action = actionFor(state, { type }, NOW);
      expect(action === null ? state : run([action], state)).toBe(state);
    }
  });
});

describe('cover', () => {
  const covered = run([go('map'), onMap({ type: 'toggle-cover' })]);

  it('can rate a point only after it is uncovered', () => {
    expect(openCard(covered)).toBeNull();
    const open = run([{ type: 'reveal' }], covered);
    expect(openCard(open)).toMatchObject({ cardId: 'topic:motion' });
  });

  it('saves the rating and goes on to the next covered point', () => {
    const next = rate(run([{ type: 'reveal' }], covered));
    expect(next.learning?.map).toMatchObject({ selectedId: speed.id, cover: { step: 'idle' } });
    const done = rate(run([{ type: 'reveal' }], next));
    expect(done.learning?.map.cover?.step).toBe('done');
    expect(openCard(done)).toBeNull();
    expect(done.session.saved.progress.map(({ cardId }) => cardId)).toEqual([
      'topic:motion',
      `node:${speed.id}`,
    ]);
  });

  it('rates a point only once', () => {
    const next = rate(run([{ type: 'reveal' }], covered));
    expect(openCard(run([onMap({ type: 'select', nodeId: 'motion' })], next))).toBeNull();
  });

  it('keeps the point when saving fails and lets nobody leave before that', () => {
    const busy = run([{ type: 'reveal' }, saving], covered);
    expect(run([go('data'), onMap({ type: 'toggle-cover' })], busy)).toBe(busy);
    const state = run([failed], busy);
    expect(state.learning?.map).toMatchObject({ selectedId: 'motion', cover: { step: 'failed' } });
    expect(openCard(state)).not.toBeNull();
  });

  it('announces positions, opened points and results, but never a covered point', () => {
    const says = (state: ReadyState) => announcementOf(state, 'en', NOW);
    expect(says(covered)).toBe('The points are covered. Covered point 1 of 2');
    const open = run([{ type: 'reveal' }], covered);
    expect(says(open)).toBe('Motion');
    expect(says(rate(open))).toMatch(/^Saved\. “Motion” returns .+\. Covered point 2 of 2$/);
    expect(says(run([onMap({ type: 'leave' })], covered))).toBe('Nothing is covered.');
  });
});

describe('review', () => {
  const start = run([go('review')]);
  const queue = (state: ReadyState) =>
    state.screen.name === 'review' ? state.screen.queue.map(({ id }) => id) : null;

  it('goes through a fixed queue one saved rating at a time', () => {
    expect(queue(start)).toEqual(['topic:motion', `node:${speed.id}`, 'term:speed']);
    expect(openCard(start)).toBeNull();
    const second = rate(run([{ type: 'reveal' }], start), 'again');
    expect(queue(second)).toEqual([`node:${speed.id}`, 'term:speed']);
    expect(second.screen).toMatchObject({ done: 1, step: 'front' });
  });

  it('keeps the card when saving fails', () => {
    const state = run([{ type: 'reveal' }, saving, failed], start);
    expect(queue(state)).toHaveLength(3);
    expect(openCard(state)).toMatchObject({ cardId: 'topic:motion' });
  });

  it('ends empty, has nothing to reveal then, and starts anew when cards are due', () => {
    let state = start;
    for (let card = 0; card < 3; card += 1) state = rate(run([{ type: 'reveal' }], state));
    expect(state.screen).toMatchObject({ queue: [], done: 3 });
    expect(run([{ type: 'reveal' }], state)).toBe(state);
    expect(queue(run([go('review')], state))).toEqual([]);
    const later = NOW + 100 * 86_400_000;
    expect(queue(run([go('review', later)], state))).toHaveLength(3);
  });

  it('does not restart a session that is under way', () => {
    const second = rate(run([{ type: 'reveal' }], start));
    expect(run([go('review')], second)).toBe(second);
  });
});

describe('exercises', () => {
  const practice = run([{ type: 'open-exercises' }]);
  const solo = (state: ReadyState) => {
    if (state.screen.name !== 'exercise' || state.screen.exercise === null) {
      throw new Error('Expected an open exercise');
    }
    return state.screen.exercise;
  };
  const onExercise = (action: Extract<AppAction, { type: 'exercise' }>['action']): AppAction => ({
    type: 'exercise',
    action,
  });
  const savingAnswer = onExercise({ type: 'input', input: 'saving' });

  function answer(state: ReadyState, isRight: boolean, now = NOW): ReadyState {
    const { exercise, variant, hintsShown, attempt } = solo(state);
    const task = drawTask(exercise, variant);
    if (task === null) throw new Error('Expected a task');
    const graded = recordAnswer(
      {
        subjectId: 'physics',
        task,
        answer: { value: isRight ? task.result : task.result * 2, unit: '' },
        hintsUsed: hintsShown,
        isRetry: attempt !== null,
      },
      progressOf(state.session.saved.progress, 'physics'),
      now,
    );
    return run([savingAnswer, { type: 'answered', graded }], state);
  }

  it('opens the first exercise with numbers nobody has seen', () => {
    expect(solo(practice)).toMatchObject({
      exercise: { id: 'average-speed' },
      variant: 1,
      hintsShown: 0,
      attempt: null,
      input: 'ready',
    });
    const later = run([go('map'), { type: 'open-exercises' }], answer(practice, false));
    expect(solo(later)).toMatchObject({ variant: 2, attempt: null });
  });

  it('has nothing to open in a subject without exercises', () => {
    const bare = { ...subject, id: 'art', exercises: [] };
    const state = run([{ type: 'open-subject', subject: bare }, { type: 'open-exercises' }]);
    expect(state.screen).toEqual({ name: 'exercise', exercise: null });
    expect(run([onExercise({ type: 'hint' })], state)).toBe(state);
  });

  it('takes another try and more hints after a wrong answer, with the same numbers', () => {
    const wrong = answer(practice, false);
    expect(solo(wrong)).toMatchObject({
      variant: 1,
      attempt: { outcome: 'wrong-value', cardId: 'exercise:average-speed' },
      input: 'ready',
    });
    expect(wrong.session.saved.attempts).toHaveLength(1);
    expect(wrong.session.saved.progress.map(({ cardId }) => cardId)).toEqual([
      'topic:motion',
      'exercise:average-speed',
    ]);
    const right = answer(run([onExercise({ type: 'hint' })], wrong), true, NOW + 1);
    expect(solo(right).attempt).toMatchObject({ outcome: 'correct', hintsUsed: 1 });
    expect(right.session.saved.progress).toMatchObject([{ reviewCount: 2 }, { reviewCount: 2 }]);
  });

  it('shows the solution only after an answer', () => {
    const open = onExercise({ type: 'solution' });
    expect(run([open], practice)).toBe(practice);
    expect(solo(run([open], answer(practice, false))).isSolutionShown).toBe(true);
  });

  it('starts clean with new numbers and with another exercise', () => {
    const used = run([onExercise({ type: 'hint' })], answer(practice, false));
    const clean = { hintsShown: 0, isSolutionShown: false, attempt: null, input: 'ready' };
    expect(solo(run([onExercise({ type: 'new-numbers' })], used))).toMatchObject({
      ...clean,
      variant: 2,
    });
    const [first] = subject.exercises;
    if (first === undefined) throw new Error('Expected an exercise');
    const two = { ...subject, exercises: [first, { ...first, id: 'second' }] };
    const state = run([
      { type: 'reload', saved: { ...session.saved, subjects: [two] } },
      { type: 'open-exercises' },
      onExercise({ type: 'hint' }),
    ]);
    const next = run([onExercise({ type: 'step', step: 'next' })], state);
    expect(solo(next)).toMatchObject({ ...clean, exercise: { id: 'second' }, variant: 1 });
    expect(run([onExercise({ type: 'step', step: 'next' })], next)).toBe(next);
  });

  it('reveals hints one by one with H, until none is left', () => {
    const pressH = (state: ReadyState) => {
      const action = actionFor(state, { type: 'hint' }, NOW);
      return action === null ? state : run([action], state);
    };
    let state = practice;
    for (const expected of [1, 2, 3]) {
      state = pressH(state);
      expect(solo(state).hintsShown).toBe(expected);
    }
    expect(pressH(state)).toBe(state);
    const map = run([go('map')]);
    expect(pressH(map)).toBe(map);
  });

  it('has no more hints once the numbers are solved or the solution is open', () => {
    const solved = answer(practice, true);
    const shown = run([onExercise({ type: 'solution' })], answer(practice, false));
    for (const closed of [solved, shown]) {
      expect(run([onExercise({ type: 'hint' })], closed)).toBe(closed);
    }
  });

  it('lets nobody leave while an answer is being saved, and can send it again', () => {
    const busy = run([savingAnswer], practice);
    expect(isWriting(busy)).toBe(true);
    const leave: AppAction[] = [go('data'), go('review'), onExercise({ type: 'new-numbers' })];
    expect(run(leave, busy)).toBe(busy);
    const state = run([onExercise({ type: 'input', input: 'failed' })], busy);
    expect(solo(state)).toMatchObject({ variant: 1, attempt: null, input: 'failed' });
    expect(solo(answer(state, true)).attempt?.outcome).toBe('correct');
  });

  it('brings a wrong answer back as a flashcard', () => {
    const wrong = answer(practice, false);
    const ids = (now: number) => {
      const { screen } = run([go('review', now)], wrong);
      return screen.name === 'review' ? screen.queue.map(({ id }) => id) : [];
    };
    expect(ids(NOW)).not.toContain('exercise:average-speed');
    expect(ids(NOW + 2 * 86_400_000)).toContain('exercise:average-speed');
  });

  it('announces the exercise, then the verdict, then each hint', () => {
    const says = (state: ReadyState) => announcementOf(state, 'en', NOW);
    expect(says(practice)).toBe('Exercise 1 of 1 Average speed Variant #1');
    const wrong = answer(practice, false);
    expect(says(wrong)).toBe(
      'Not yet. Check your calculation or use a hint. Topic mastery: 18% In FSRS cards, review tomorrow',
    );
    expect(says(run([onExercise({ type: 'hint' })], wrong))).toBe('Hint 1/3 Change of position.');
    expect(says(run([onExercise({ type: 'solution' })], wrong))).toMatch(
      /^Not yet\. Compare your calculation with the solution\. /,
    );
    expect(says(answer(practice, true))).toBe('That is right! Topic mastery: 60%');
  });
});

describe('keys', () => {
  const press = (state: ReadyState, shortcut: Parameters<typeof actionFor>[1]) => {
    const action = actionFor(state, shortcut, NOW);
    return action === null ? state : run([action], state);
  };

  it('use Escape for the innermost thing that is open', () => {
    const study = run([go('map'), { type: 'read-topic', topic }]);
    expect(press(study, { type: 'back' }).screen.name).toBe('map');
    const map = run([go('map'), onMap({ type: 'toggle-cover' })]);
    const uncovered = press(map, { type: 'back' });
    expect(uncovered.learning?.map.cover).toBeNull();
    expect(press(uncovered, { type: 'back' })).toBe(uncovered);
    const review = run([go('review')]);
    expect(press(review, { type: 'back' })).toBe(review);
  });

  it('move on the map only', () => {
    const map = run([go('map')]);
    expect(press(map, { type: 'step', step: 'child' }).learning?.map.selectedId).toBe('motion');
    const glossary = run([go('glossary')]);
    for (const type of ['cover', 'focus', 'reveal'] as const) {
      expect(press(glossary, { type })).toBe(glossary);
    }
    expect(press(glossary, { type: 'step', step: 'next' })).toBe(glossary);
  });
});

describe('tutor', () => {
  const thread = {
    id: 'thread-1',
    subjectId: subject.id,
    startedAt: NOW,
    topic: null,
    messages: [],
    quizzes: [],
  };
  const onTutor = (action: Extract<AppAction, { type: 'tutor' }>['action']): AppAction => ({
    type: 'tutor',
    action,
  });
  const saving = onTutor({ type: 'exchange', exchange: { step: 'saving' } });

  it('opens with Command+3, for the subject being learned', () => {
    const press = {
      key: '3',
      code: 'Digit3',
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      isComposing: false,
      defaultPrevented: false,
    };
    const shortcut = matchShortcut(press, null, true, true);
    if (shortcut === null || shortcut.type === 'rate') throw new Error('Expected a section key');
    const action = actionFor(opened as ReadyState, shortcut, NOW);
    const state = run(action === null ? [] : [action]);
    expect(state.screen).toMatchObject({ name: 'tutor', tutor: { view: 'chat', draft: '' } });
  });

  it('holds the screen while it saves, but not while it waits for the model', () => {
    const asking = run([go('tutor'), onTutor({ type: 'exchange', exchange: { step: 'asking' } })]);
    expect(isWriting(asking)).toBe(false);
    expect(run([go('map')], asking).screen.name).toBe('map');
    const busy = run([saving], asking);
    expect(isWriting(busy)).toBe(true);
    expect(run([go('map')], busy)).toBe(busy);
  });

  it('keeps saved changes after the student has left the screen', () => {
    const message = {
      role: 'student',
      request: 'question',
      text: 'Why?',
      sentAt: NOW + 1,
    } as const;
    const state = run([
      go('tutor'),
      go('map'),
      { type: 'tutor-changed', changes: [{ type: 'start-thread', thread }] },
      { type: 'tutor-changed', changes: [{ type: 'add-message', threadId: thread.id, message }] },
      onTutor({ type: 'exchange', exchange: { step: 'idle' } }),
    ]);
    expect(state.screen.name).toBe('map');
    expect(state.session.saved.tutor.threads).toEqual([{ ...thread, messages: [message] }]);
  });

  it('remembers a saved provider and a wrong quiz answer as a review', () => {
    const provider: ProviderSettings = {
      provider: 'ollama',
      model: 'llama3',
      baseUrl: 'http://localhost:11434/v1',
    };
    const card = { subjectId: subject.id, cardId: termCardId('speed') };
    const progress = recordReview(card, null, 'again', NOW);
    const state = run([
      go('tutor'),
      { type: 'provider-saved', provider },
      { type: 'tutor-reviewed', progress },
    ]);
    expect(state.session.saved.tutor.provider).toEqual(provider);
    expect(state.session.saved.progress).toEqual([progress]);
  });

  it('closes the open definition with Escape, then the provider view', () => {
    const press = (state: ReadyState) => {
      const action = actionFor(state, { type: 'back' }, NOW);
      return action === null ? state : run([action], state);
    };
    const open = run([
      go('tutor'),
      onTutor({ type: 'show', view: 'provider' }),
      onTutor({ type: 'show', view: 'chat' }),
      onTutor({ type: 'open-term', term: { sentAt: NOW, termId: 'speed' } }),
    ]);
    const closed = press(open);
    expect(closed.screen).toMatchObject({ tutor: { term: null, view: 'chat' } });
    expect(press(closed)).toBe(closed);
    const provider = run([onTutor({ type: 'show', view: 'provider' })], closed);
    expect(press(provider).screen).toMatchObject({ tutor: { view: 'chat' } });
  });
});

describe('data', () => {
  it('ignores an export that ends after the user left', () => {
    const state = run([
      go('data'),
      { type: 'export', state: 'saving' },
      go('subjects'),
      { type: 'export', state: 'saved' },
    ]);
    expect(state.screen).toEqual({ name: 'subjects' });
  });

  it('stays locked when the check of another file ends during an import', () => {
    const file = { fileName: 'a.json', snapshot: {} as Snapshot, preview: {} as ImportPreview };
    const importing = run([
      go('data'),
      { type: 'import', state: { ...file, status: 'importing' } },
    ]);
    for (const state of [
      { ...file, status: 'ready' },
      { status: 'rejected', fileName: 'b.json', problems: [] },
      { status: 'failed', during: 'check' },
    ] as const) {
      expect(run([{ type: 'import', state }], importing)).toBe(importing);
    }
    const ended = run([{ type: 'import', state: { status: 'done' } }], importing);
    expect(isWriting(ended)).toBe(false);
  });

  it('takes imported preferences only where the user has not chosen', () => {
    const state = run([
      { type: 'choose', preference: { theme: 'dark', singleKeys: false } },
      {
        type: 'reload',
        saved: { ...session.saved, locale: 'pl', theme: 'light', singleKeys: true },
      },
    ]);
    expect(state.session.saved).toMatchObject({ locale: 'pl', theme: 'dark', singleKeys: false });
  });

  it('keeps the draft on the screen, because the last edit may not be saved yet', () => {
    const draft = draftOf(appealReply);
    const state = run([
      { type: 'intake-draft-changed', draft },
      { type: 'reload', saved: { ...session.saved, intakeDraft: draftOf(appealReply, 1) } },
    ]);
    expect(state.session.saved.intakeDraft).toBe(draft);
  });

  it('continues with the fresh copy of the subject, and anew when a selected point is gone', () => {
    const before = run([go('map'), onMap({ type: 'select', nodeId: speed.id })]);
    const reload = (subjects: readonly StudySubject[]) =>
      run([{ type: 'reload', saved: { ...session.saved, subjects } }], before).learning;
    const fresh = structuredClone(subject);
    expect(reload([other, fresh])?.subject).toBe(fresh);
    expect(reload([other, fresh])?.map.selectedId).toBe(speed.id);
    expect(reload([other, sample])).toMatchObject({ subject: sample, map: { selectedId: 'root' } });
    expect(reload([other])?.subject).toBe(other);
  });
});

describe('the knowledge base', () => {
  const { subject: optics, flashcards } = sampleStudySet('optics');
  const applied = studySubject(optics, flashcards);
  const apply = {
    type: 'study-set-applied',
    saved: { ...session.saved, subjects: [subject, other, applied] },
    subjectId: 'optics',
  } satisfies AppAction;
  const applying: AppAction = { type: 'applying', step: 'saving' };

  it('opens an applied set on the map and in the review, with its questions first', () => {
    const state = run([go('intake'), applying, apply]);
    expect(state.screen).toEqual({ name: 'intake', applying: 'done' });
    expect(state.learning).toMatchObject({ subject: applied, map: { selectedId: 'root' } });
    const review = run([go('review')], state);
    if (review.screen.name !== 'review') throw new Error('Expected a review');
    expect(review.screen.queue.map(({ id }) => id)).toEqual([
      'flashcard:c1',
      'flashcard:a2',
      'topic:motion',
      'term:speed',
    ]);
  });

  it('saves the rating of a question under its flashcard', () => {
    const front = run([go('intake'), applying, apply, go('review')]);
    expect(openCard(front)).toBeNull();
    const rated = rate(run([{ type: 'reveal' }], front));
    expect(rated.session.saved.progress).toMatchObject([
      { subjectId: 'optics', cardId: 'flashcard:c1', reviewCount: 1 },
    ]);
    expect(rated.notice).toMatchObject({ name: flashcards[0]?.question });
    expect(rated.screen).toMatchObject({ done: 1, queue: [{ id: 'flashcard:a2' }, {}, {}] });
  });

  it('goes on with the draft that the database marked as applied', () => {
    const draft = draftOf(appealReply);
    const intakeDraft = { ...draft, appliedAt: 5 };
    const state = run([
      go('intake'),
      { type: 'intake-draft-changed', draft },
      applying,
      { ...apply, saved: { ...apply.saved, intakeDraft } },
    ]);
    expect(state.session.saved.intakeDraft).toBe(intakeDraft);
    expect(state.screen).toEqual({ name: 'intake', applying: 'done' });
  });

  it('keeps the place on the map when the set was open already', () => {
    const select = onMap({ type: 'select', nodeId: 'motion' });
    const state = run([go('intake'), applying, apply, go('map'), select, go('intake'), apply]);
    expect(state.learning?.map.selectedId).toBe('motion');
  });

  it('lets nobody leave while a set is being applied, and says when that failed', () => {
    const busy = run([go('intake'), applying]);
    expect(isWriting(busy)).toBe(true);
    expect(run([go('review')], busy)).toBe(busy);
    const stopped = run([{ type: 'applying', step: 'failed' }], busy);
    expect(stopped.screen).toEqual({ name: 'intake', applying: 'failed' });
    expect(stopped.learning?.subject).toBe(subject);
  });

  it('keeps the draft while the student is elsewhere', () => {
    const draft = draftOf(appealReply);
    const changed: AppAction = { type: 'intake-draft-changed', draft };
    const state = run([go('intake'), applying, apply, changed, go('data')]);
    expect(state.session.saved.intakeDraft).toBe(draft);
    expect(run([go('intake')], state).screen).toEqual({ name: 'intake', applying: 'idle' });
  });
});

it('keeps a warning about a setting while the user works on the map', () => {
  const state = run([
    go('map'),
    { type: 'setting-not-saved' },
    onMap({ type: 'step', step: 'child' }),
  ]);
  expect(state.notice).toEqual({ type: 'setting-not-saved' });
});
