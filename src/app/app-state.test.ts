import { describe, expect, it } from 'vitest';
import { termCardId } from '../domain/cards/cards';
import { newSubject } from '../domain/course/new-subject';
import { type ListedTopic, mapSubjectId } from '../domain/course/topic';
import { recordAnswer } from '../domain/exercises/attempt';
import { drawTask } from '../domain/exercises/task';
import type { Rating } from '../domain/fsrs/fsrs-state';
import type { StudySubject } from '../domain/kb-intake/study-set';
import type { Topic } from '../domain/knowledge/subject';
import { createEntry, EMPTY_ORGANIZER } from '../domain/organizer/entry';
import { progressOf, recordReview } from '../domain/progress/card-progress';
import type { ImportPreview, Snapshot } from '../domain/snapshot/snapshot';
import type { ProviderSettings } from '../domain/tutor/provider';
import { EMPTY_TUTOR } from '../domain/tutor/thread';
import { inMemoryDatabase } from '../testing/in-memory-database';
import { draftOf } from '../testing/sample-intake-draft';
import { sampleOpenTest } from '../testing/sample-open-tests';
import { appealReply, sampleStudySet, studySubject } from '../testing/sample-study-set';
import { sampleSubject } from '../testing/sample-subject';
import { listed, sampleTopic, sampleTopicMap, topicId } from '../testing/sample-topics';
import { announcementOf } from './announcement';
import {
  type AppAction,
  type AppState,
  actionFor,
  chatSubjects,
  isActive,
  isWriting,
  type OpenTestPanel,
  type OpenTestSetup,
  openCard,
  ownerOf,
  type ReadyState,
  type TopicsPanel,
  updateApp,
} from './app-state';
import type { FormAction, PanelAction } from './calendar-panel';
import { courseScope } from './open-test-scope';
import type { Section } from './sections';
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
const OLLAMA: ProviderSettings = {
  provider: 'ollama',
  model: 'llama3',
  baseUrl: 'http://localhost:11434/v1',
};

const session = {
  database: inMemoryDatabase(),
  saved: {
    subjects: [subject, other],
    topics: [],
    progress: [],
    attempts: [],
    openTests: [],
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
const learn = (chosen: StudySubject): AppAction => ({
  type: 'choose-place',
  place: { subject: chosen },
  now: NOW,
});
const openChat: AppAction = { type: 'open-chat', view: 'chat' };
const onTutor = (action: Extract<AppAction, { type: 'tutor' }>['action']): AppAction => ({
  type: 'tutor',
  action,
});

function press(state: ReadyState, shortcut: Parameters<typeof actionFor>[1]): ReadyState {
  const action = actionFor(state, shortcut, NOW);
  return action === null ? state : run([action], state);
}
const pressEscape = (state: ReadyState) => press(state, { type: 'back' });

function rate(state: ReadyState, rating: Rating = 'good', now = NOW): ReadyState {
  const card = openCard(state);
  if (card === null) throw new Error('Expected an open card');
  const progress = recordReview(card, null, rating, now);
  return run([saving, { type: 'reviewed', progress }], state);
}

describe('sections', () => {
  it('starts on the assessments with the first subject, so that every section opens at once', () => {
    expect(run([]).screen).toEqual({ name: 'assessments' });
    for (const section of [
      'calendar',
      'assessments',
      'map',
      'topics',
      'open-test',
      'review',
      'glossary',
      'new-subject',
      'intake',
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
    for (const section of ['map', 'topics', 'open-test', 'review', 'glossary'] as const) {
      expect(run([go(section)], empty)).toBe(empty);
    }
    for (const section of ['calendar', 'assessments', 'new-subject', 'intake', 'data'] as const) {
      expect(run([go(section)], empty).screen.name).toBe(section);
    }
  });

  it('keeps the map as it was, and starts it anew for another subject', () => {
    const before = run([go('map'), onMap({ type: 'select', nodeId: 'motion' })]);
    const after = run([go('data'), learn(subject)], before);
    expect(after.screen).toEqual({ name: 'map', isFull: false });
    expect(after.learning).toEqual(before.learning);
    const changed = run([learn(other)], before);
    expect(changed.learning).toMatchObject({ subject: other, map: { selectedId: 'root' } });
  });

  it('goes back to the assessments from the row that is active, and stays when that is theirs', () => {
    for (const place of ['calendar', 'intake', 'data'] as const) {
      const choose: AppAction = { type: 'choose-place', place, now: NOW };
      const open = run([choose]);
      expect(open.screen.name).toBe(place);
      expect(run([choose], open).screen).toEqual({ name: 'assessments' });
    }
    const ground = run([]);
    expect(run([{ type: 'choose-place', place: 'assessments', now: NOW }], ground)).toBe(ground);
  });

  it('counts a subject as active on each of its screens', () => {
    const screens: AppAction[] = [
      go('map'),
      go('review'),
      go('glossary'),
      { type: 'read-topic', topic },
      { type: 'open-exercises' },
    ];
    for (const open of screens) {
      expect(run([open, learn(subject)]).screen).toEqual({ name: 'assessments' });
      expect(run([open, learn(other)])).toMatchObject({
        screen: { name: 'map' },
        learning: { subject: other },
      });
    }
    expect(run([go('data'), learn(subject)]).screen.name).toBe('map');
  });

  it('opens the views with Mod+1 and 2 and the first subjects from Mod+3 on', () => {
    const subjects = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) =>
      studySubject(sampleSubject(id)),
    );
    const many = run([{ type: 'reload', saved: { ...session.saved, subjects } }]);
    const at = (position: number) => press(many, { type: 'place', position });
    expect(press(many, { type: 'place', position: 1 })).toBe(many);
    expect(press(at(2), { type: 'place', position: 1 }).screen.name).toBe('assessments');
    expect(at(2).screen.name).toBe('calendar');
    expect([3, 4, 5, 6, 7, 8, 9].map((position) => at(position).learning?.subject.id)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'f',
      'g',
    ]);
    expect(at(9).screen.name).toBe('map');
    expect(press(at(9), { type: 'place', position: 9 }).screen.name).toBe('assessments');
    expect(actionFor(run([]), { type: 'place', position: 6 }, NOW)).toBeNull();
  });

  it('leads back to the map from a topic, and to the assessments from everything else', () => {
    const back: AppAction = { type: 'back' };
    expect(run([{ type: 'read-topic', topic }, back]).screen.name).toBe('map');
    for (const section of ['map', 'open-test', 'review', 'glossary', 'intake', 'data'] as const) {
      expect(run([go(section), back]).screen).toEqual({ name: 'assessments' });
    }
    const calendar = run([go('calendar')]);
    expect(run([back], calendar)).toBe(calendar);
  });

  it('changes only the frame when the map fills the window', () => {
    const map = run([go('map'), onMap({ type: 'select', nodeId: 'motion' })]);
    const full = run([{ type: 'full-screen', isFull: true }], map);
    expect(full).toEqual({ ...map, screen: { name: 'map', isFull: true } });
    expect(run([{ type: 'full-screen', isFull: false }], full)).toEqual(map);
    const ground = run([]);
    expect(run([{ type: 'full-screen', isFull: true }], ground)).toBe(ground);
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

describe('the assessments and the calendar', () => {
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
  const type = (text: string): AppAction => ({
    type: 'organizer',
    action: { type: 'type', text, isUnderstood: false },
  });
  const addExam: AppAction[] = [
    { type: 'organizer', action: { type: 'add', entryId: exam.id } },
    { type: 'organizer-changed', change: { type: 'save-entry', entry: exam } },
  ];

  it('shows a saved change at once, and keeps it when the user has left', () => {
    const added = run([go('assessments'), ...addExam]);
    expect(added.session.saved.organizer.entries).toEqual([exam]);
    expect(added.organizer.message).toMatchObject({ type: 'added' });
    const left = run([go('map'), ...addExam]);
    expect(left.screen.name).toBe('map');
    expect(left.session.saved.organizer.entries).toEqual([exam]);
    expect(run([go('assessments')], left).organizer.message).toBeNull();
  });

  it('says that a change failed on the screens that show it, and in a notice elsewhere', () => {
    const change = { type: 'remove-entry', entry: exam } as const;
    const fails: AppAction = { type: 'organizer-not-changed', change };
    for (const section of ['assessments', 'calendar'] as const) {
      const here = run([go(section), fails]);
      expect(here.organizer.message).toMatchObject({ type: 'not-saved' });
      expect(here.notice).toBeNull();
    }
    expect(run([go('map'), fails]).notice).toEqual({ type: 'change-not-saved' });
  });

  it('lets nobody leave while an entry is being added', () => {
    const busy = run(addExam.slice(0, 1));
    expect(isWriting(busy)).toBe(true);
    expect(run([go('data')], busy)).toBe(busy);
  });

  it('shares what is typed between its screens and keeps it while the user is elsewhere', () => {
    const typed = run([type('stats ex'), go('calendar')]);
    expect(typed.organizer.text).toBe('stats ex');
    expect(run([go('data'), go('assessments')], typed).organizer.text).toBe('stats ex');
  });

  it('forgets what happened to the last change once the user goes elsewhere', () => {
    const remove: AppAction = {
      type: 'organizer-changed',
      change: { type: 'remove-entry', entry: exam },
    };
    const removed = run([go('assessments'), ...addExam, remove]);
    expect(removed.organizer).toMatchObject({ message: { type: 'removed' }, removed: exam });
    expect(run([go('calendar')], removed).organizer).toMatchObject({
      message: null,
      removed: null,
    });
  });

  it('reads out what was typed, then what happened to it', () => {
    const says = (state: ReadyState) => announcementOf(state, 'en', NOW);
    expect(says(run([type('astronomy')]))).toBe('');
    const typed = run([type('exam tomorrow')]);
    expect(says(typed)).toMatch(/^Exam · .+ · 60% of grade$/);
    expect(says(run([go('calendar')], typed))).toBe('');
    const added = run([go('assessments'), ...addExam]);
    expect(says(added)).toBe('Added: Physics: Exam');
  });

  const onPanel = (action: PanelAction): AppAction => ({
    type: 'organizer',
    action: { type: 'panel', action },
  });
  const openForm = onPanel({ type: 'open-entry', id: exam.id, date: exam.date });
  const openFile = onPanel({
    type: 'open-import',
    file: { id: 'file', fileName: 'a.txt', rows: [], unread: [] },
  });

  it('close what is open on the calendar with Escape, after the chat and before the screen', () => {
    for (const open of [openForm, openFile]) {
      const calendar = run([go('calendar'), open, openChat]);
      const withoutChat = pressEscape(calendar);
      expect(withoutChat).toMatchObject({ chat: { isOpen: false }, screen: { name: 'calendar' } });
      expect(withoutChat.organizer.panel).not.toBeNull();
      const closed = pressEscape(withoutChat);
      expect(closed).toMatchObject({ screen: { name: 'calendar' }, organizer: { panel: null } });
      expect(pressEscape(closed).screen).toEqual({ name: 'assessments' });
    }
  });

  it('keep an open form while the student is elsewhere, where Escape does not close it', () => {
    const away = run([go('calendar'), openForm, go('data')]);
    expect(pressEscape(away).screen).toEqual({ name: 'assessments' });
    expect(run([go('calendar')], away).organizer.panel).toMatchObject({ type: 'entry' });
    expect(pressEscape(run([go('assessments')], away)).organizer.panel).not.toBeNull();
  });

  it('let nobody leave or close the panel while it is being saved', () => {
    for (const [open, save] of [
      [openForm, onPanel({ type: 'save-entry' })],
      [openFile, onPanel({ type: 'save-import' })],
    ] as const) {
      const busy = run([go('calendar'), open, save]);
      expect(isWriting(busy)).toBe(true);
      expect(pressEscape(busy)).toBe(busy);
      expect(run([go('assessments')], busy)).toBe(busy);
    }
  });

  const onForm = (action: FormAction): AppAction => ({
    type: 'organizer',
    action: { type: 'form', action },
  });
  const editExam = onForm({ type: 'open-saved', entry: exam });

  it('close the form of the assessments with Escape, after the chat and only there', () => {
    const open = run([go('assessments'), ...addExam, editExam, openChat]);
    const withoutChat = pressEscape(open);
    expect(withoutChat).toMatchObject({
      chat: { isOpen: false },
      organizer: { form: { id: exam.id } },
    });
    const closed = pressEscape(withoutChat);
    expect(closed).toMatchObject({ screen: { name: 'assessments' }, organizer: { form: null } });
    expect(pressEscape(closed)).toBe(closed);
    const onCalendar = pressEscape(run([go('calendar')], withoutChat));
    expect(onCalendar).toMatchObject({
      screen: { name: 'assessments' },
      organizer: { form: { id: exam.id } },
    });
  });

  it('save a changed entry in place, let nobody leave meanwhile, and say so', () => {
    const project = { ...exam, kind: 'project', subjectId: null, note: 'raport' } as const;
    const busy = run([
      go('assessments'),
      ...addExam,
      type('exam tomorrow'),
      editExam,
      onForm({ type: 'save-entry' }),
    ]);
    expect(isWriting(busy)).toBe(true);
    expect(pressEscape(busy)).toBe(busy);
    expect(run([go('calendar')], busy)).toBe(busy);
    const done = run(
      [{ type: 'organizer-changed', change: { type: 'save-entry', entry: project } }],
      busy,
    );
    expect(done.session.saved.organizer.entries).toEqual([project]);
    expect(done.organizer).toMatchObject({ form: null, day: null, text: 'exam tomorrow' });
    expect(announcementOf(done, 'en', NOW)).toBe('Saved: Raport: Project');
    expect(run([go('calendar')], done).organizer.message).toBeNull();
  });

  it('take all imported entries at once and say how many', () => {
    const second = { ...exam, id: 'exam-2' };
    const importing = run([go('calendar'), openFile, onPanel({ type: 'save-import' })]);
    const partly = run(
      [{ type: 'entries-imported', entries: [exam], isComplete: false }],
      importing,
    );
    expect(partly.session.saved.organizer.entries).toEqual([exam]);
    expect(isWriting(partly)).toBe(false);
    expect(partly.organizer.panel).toMatchObject({ step: { name: 'failed', added: 1 } });
    const done = run(
      [
        onPanel({ type: 'save-import' }),
        { type: 'entries-imported', entries: [second], isComplete: true },
      ],
      partly,
    );
    expect(done.session.saved.organizer.entries).toEqual([exam, second]);
    expect(announcementOf(done, 'en', NOW)).toBe('Dates added: 1');
  });

  it('have no use for the keys that rate, cover or reveal, and Escape leads to the assessments', () => {
    for (const section of ['assessments', 'calendar'] as const) {
      const state = run([go(section)]);
      expect(openCard(state)).toBeNull();
      for (const type of ['cover', 'focus', 'reveal', 'hint'] as const) {
        expect(press(state, { type })).toBe(state);
      }
      expect(pressEscape(state).screen).toEqual({ name: 'assessments' });
    }
    expect(pressEscape(opened as ReadyState)).toBe(opened);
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
    const state = run([learn(bare), { type: 'open-exercises' }]);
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
  it('close one layer at a time with Escape: chat, Cover, branch, full screen, map', () => {
    let state = run([
      go('map'),
      onMap({ type: 'select', nodeId: 'motion' }),
      { type: 'full-screen', isFull: true },
      onMap({ type: 'toggle-focus' }),
      onMap({ type: 'toggle-cover' }),
      openChat,
      onTutor({ type: 'open-term', term: { sentAt: NOW, termId: 'speed' } }),
    ]);
    const layers = () => ({
      term: state.chat.tutor.term !== null,
      chat: state.chat.isOpen,
      cover: state.learning?.map.cover != null,
      branch: state.learning?.map.focusId != null,
      isFull: state.screen.name === 'map' && state.screen.isFull,
    });
    const all = { term: true, chat: true, cover: true, branch: true, isFull: true };
    expect(layers()).toEqual(all);
    for (const closed of ['term', 'chat', 'cover', 'branch', 'isFull'] as const) {
      all[closed] = false;
      state = pressEscape(state);
      expect(layers()).toEqual(all);
      expect(state.screen.name).toBe('map');
    }
    state = pressEscape(state);
    expect(state.screen).toEqual({ name: 'assessments' });
    expect(pressEscape(state)).toBe(state);
  });

  it('close the whole chat with Escape from its provider view', () => {
    const provider = run([go('glossary'), { type: 'open-chat', view: 'provider' }]);
    const closed = pressEscape(provider);
    expect(closed).toMatchObject({ chat: { isOpen: false }, screen: { name: 'glossary' } });
  });

  it('cancel a file that waits for a decision before they leave the settings', () => {
    const file = { fileName: 'a.json', snapshot: {} as Snapshot, preview: {} as ImportPreview };
    const ready = run([go('data'), { type: 'import', state: { ...file, status: 'ready' } }]);
    const cancelled = pressEscape(ready);
    expect(cancelled.screen).toMatchObject({ name: 'data', importing: { status: 'idle' } });
    expect(pressEscape(cancelled).screen).toEqual({ name: 'assessments' });
  });

  it('go to the assessments with Escape from every other screen, a topic of the map too', () => {
    const screens: AppAction[] = [
      { type: 'read-topic', topic },
      { type: 'open-exercises' },
      go('review'),
      go('glossary'),
      go('intake'),
    ];
    for (const open of screens) {
      expect(pressEscape(run([open])).screen).toEqual({ name: 'assessments' });
    }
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

describe('chat', () => {
  const thread = {
    id: 'thread-1',
    subjectId: subject.id,
    startedAt: NOW,
    topic: null,
    messages: [],
    quizzes: [],
  };
  const exchange = (step: 'asking' | 'saving' | 'idle') =>
    onTutor({ type: 'exchange', exchange: { step } });
  const type = (draft: string) => onTutor({ type: 'type', draft });

  it('opens over the screen without changing it, and stays while the student moves', () => {
    const map = run([go('map'), onMap({ type: 'select', nodeId: 'motion' })]);
    const open = run([openChat, type('Why?')], map);
    expect(open).toMatchObject({ screen: map.screen, chat: { isOpen: true } });
    expect(open.learning).toBe(map.learning);
    for (const section of ['review', 'calendar', 'data'] as const) {
      const moved = run([go(section)], open);
      expect(moved.screen.name).toBe(section);
      expect(moved.chat).toBe(open.chat);
    }
  });

  it('keeps the question and the provider form when it is closed, but asks for keys again', () => {
    const closed = run([
      openChat,
      type('Why?'),
      onTutor({ type: 'choose-provider', provider: 'openai', saved: null }),
      onTutor({ type: 'key-checked', account: 'openai', check: 'saved' }),
      onTutor({ type: 'open-term', term: { sentAt: NOW, termId: 'speed' } }),
      { type: 'close-chat' },
    ]);
    expect(closed.chat).toMatchObject({ isOpen: false, tutor: { draft: 'Why?' } });
    const again = run([{ type: 'open-chat', view: 'provider' }], closed);
    expect(again.chat).toMatchObject({
      isOpen: true,
      tutor: { view: 'provider', draft: 'Why?', form: { provider: 'openai' }, term: null },
    });
    expect(again.chat.tutor.keys.size).toBe(0);
  });

  it('is about the subject being learned, also after that changes', () => {
    const open = run([
      go('calendar'),
      openChat,
      type('Why?'),
      onTutor({ type: 'open-term', term: { sentAt: NOW, termId: 'speed' } }),
      onTutor({ type: 'exchange', exchange: { step: 'failed', failure: 'timeout' } }),
    ]);
    const changed = run([{ type: 'choose-chat-subject', subject: other }], open);
    expect(changed).toMatchObject({
      screen: { name: 'calendar' },
      learning: { subject: other },
      chat: { isOpen: true, tutor: { draft: 'Why?', term: null, exchange: { step: 'idle' } } },
    });
    expect(run([learn(other)], open).chat.tutor.term).toBeNull();
    expect(run([learn(subject)], open).chat.tutor.term).not.toBeNull();
  });

  it('takes back the buttons of an applied set, which would open the other subject', () => {
    const intake = run([go('intake'), openChat]);
    const done = { ...intake, screen: { name: 'intake', applying: 'done' } } as const;
    const changed = run([{ type: 'choose-chat-subject', subject: other }], done);
    expect(changed.screen).toEqual({ name: 'intake', applying: 'idle' });
  });

  it('leaves the subject alone on the screens that show one', () => {
    const choose: AppAction = { type: 'choose-chat-subject', subject: other };
    for (const section of ['map', 'review', 'glossary'] as const) {
      const state = run([go(section), openChat]);
      expect(run([choose], state)).toBe(state);
    }
  });

  it('holds everything while it saves, but not while it waits for the model', () => {
    const asking = run([openChat, exchange('asking')]);
    expect(isWriting(asking)).toBe(false);
    expect(run([go('map')], asking).screen.name).toBe('map');
    const busy = run([exchange('saving')], asking);
    expect(isWriting(busy)).toBe(true);
    const leave: AppAction[] = [
      go('map'),
      { type: 'close-chat' },
      { type: 'choose-chat-subject', subject: other },
    ];
    expect(run(leave, busy)).toBe(busy);
  });

  it('opens and closes while a review is being saved', () => {
    const busy = run([{ type: 'read-topic', topic }, saving]);
    const open = run([openChat], busy);
    expect(open.chat.isOpen).toBe(true);
    expect(run([{ type: 'close-chat' }], open).chat.isOpen).toBe(false);
  });

  it('keeps saved changes after the student has closed it', () => {
    const message = {
      role: 'student',
      request: 'question',
      text: 'Why?',
      sentAt: NOW + 1,
    } as const;
    const state = run([
      openChat,
      { type: 'close-chat' },
      { type: 'tutor-changed', changes: [{ type: 'start-thread', thread }] },
      { type: 'tutor-changed', changes: [{ type: 'add-message', threadId: thread.id, message }] },
      exchange('idle'),
    ]);
    expect(state.chat.isOpen).toBe(false);
    expect(state.session.saved.tutor.threads).toEqual([{ ...thread, messages: [message] }]);
  });

  it('remembers a saved provider and a wrong quiz answer as a review', () => {
    const card = { subjectId: subject.id, cardId: termCardId('speed') };
    const progress = recordReview(card, null, 'again', NOW);
    const state = run([
      openChat,
      { type: 'provider-saved', provider: OLLAMA },
      { type: 'tutor-reviewed', progress },
    ]);
    expect(state.session.saved.tutor.provider).toEqual(OLLAMA);
    expect(state.session.saved.progress).toEqual([progress]);
  });

  it('shows an imported provider in the form, but never over what was typed there', () => {
    const imported: AppAction = {
      type: 'reload',
      saved: { ...session.saved, tutor: { ...EMPTY_TUTOR, provider: OLLAMA } },
    };
    expect(run([imported]).chat.tutor.form.model).toBe('llama3');
    const typed = onTutor({ type: 'edit-form', field: 'model', value: 'mine' });
    expect(run([typed, imported]).chat.tutor.form.model).toBe('mine');
  });
});

describe('the page of the Master', () => {
  const expand: AppAction = { type: 'open-professor' };
  const back: AppAction = { type: 'back' };
  const file = { fileName: 'a.json', snapshot: {} as Snapshot, preview: {} as ImportPreview };
  const talking: AppAction[] = [
    openChat,
    onTutor({ type: 'type', draft: 'Why?' }),
    onTutor({ type: 'open-term', term: { sentAt: NOW, termId: 'speed' } }),
    onTutor({ type: 'exchange', exchange: { step: 'asking' } }),
  ];
  const savingMessage = onTutor({ type: 'exchange', exchange: { step: 'saving' } });

  it.each<[string, AppAction[]]>([
    ['the assessments', []],
    ['the map', [go('map'), onMap({ type: 'select', nodeId: 'motion' })]],
    ['a full-screen map', [go('map'), { type: 'full-screen', isFull: true }]],
    ['a topic', [{ type: 'read-topic', topic }]],
    ['a review with an open card', [go('review'), { type: 'reveal' }]],
    ['an exercise', [{ type: 'open-exercises' }, { type: 'exercise', action: { type: 'hint' } }]],
    ['the settings', [go('data')]],
  ])('takes over the running conversation from %s, and Back restores it', (_, open) => {
    const before = run([...open, ...talking]);
    const page = run([expand], before);
    expect(page.screen.name).toBe('professor');
    expect(page.chat).toBe(before.chat);
    expect(page.learning).toBe(before.learning);
    const returned = run([back], page);
    expect(returned.screen).toEqual(before.screen);
    expect(returned.chat).toBe(before.chat);
  });

  it('goes on with a review where it was', () => {
    const second = rate(run([go('review'), { type: 'reveal' }]));
    const returned = run([expand, back], second);
    expect(returned.screen).toMatchObject({ name: 'review', done: 1, step: 'front' });
    expect(rate(run([{ type: 'reveal' }], returned)).screen).toMatchObject({ done: 2 });
  });

  it('opens a closed chat with the question that was typed there', () => {
    const closed = run([...talking.slice(0, 3), { type: 'close-chat' }]);
    expect(run([expand], closed)).toMatchObject({
      screen: { name: 'professor' },
      chat: { isOpen: true, tutor: { view: 'chat', draft: 'Why?', term: null } },
    });
  });

  it('keeps the provider form that is being filled in', () => {
    const edited = run([
      { type: 'open-chat', view: 'provider' },
      onTutor({ type: 'edit-form', field: 'model', value: 'mine' }),
    ]);
    expect(run([expand], edited).chat).toBe(edited.chat);
  });

  it('is already there when it is opened again', () => {
    const page = run([expand]);
    expect(run([expand], page)).toBe(page);
  });

  it('closes the definition with Escape, then the chat and the page with it', () => {
    const page = run([go('map'), ...talking, expand]);
    const first = pressEscape(page);
    expect(first).toMatchObject({ screen: page.screen, chat: { tutor: { term: null } } });
    const second = pressEscape(first);
    expect(second.screen).toEqual({ name: 'assessments' });
    expect(second.chat).toMatchObject({ isOpen: false, tutor: { draft: 'Why?' } });
  });

  it('leads to any row of the sidebar with the chat still open', () => {
    const page = run([go('map'), ...talking, expand]);
    for (const place of ['assessments', 'calendar', 'intake', 'data'] as const) {
      const left = run([{ type: 'choose-place', place, now: NOW }], page);
      expect(left.screen.name).toBe(place);
      expect(left.chat).toBe(page.chat);
    }
    expect(run([learn(subject)], page)).toMatchObject({
      screen: { name: 'map' },
      chat: { isOpen: true },
    });
  });

  it('neither opens nor closes while something is being saved', () => {
    const rating = run([{ type: 'read-topic', topic }, openChat, saving]);
    expect(run([expand], rating)).toBe(rating);
    const asking = run([openChat, savingMessage]);
    expect(run([expand], asking)).toBe(asking);
    const page = run([openChat, expand, savingMessage]);
    expect(run([back, go('data'), { type: 'close-chat' }, learn(other)], page)).toBe(page);
    expect(pressEscape(page)).toBe(page);
  });

  it('puts the map behind it when another subject is chosen over a screen of the first', () => {
    const choose = (chosen: StudySubject): AppAction => ({
      type: 'choose-chat-subject',
      subject: chosen,
    });
    const page = run([{ type: 'read-topic', topic }, openChat, expand]);
    expect(run([choose(subject)], page)).toBe(page);
    const changed = run([choose(other)], page);
    expect(changed).toMatchObject({ screen: { name: 'professor' }, learning: { subject: other } });
    expect(run([back], changed).screen).toEqual({ name: 'map', isFull: false });
    const overCalendar = run([go('calendar'), openChat, expand, choose(other), back]);
    expect(overCalendar.screen).toEqual({ name: 'calendar' });
  });

  it('forgets a result that could no longer reach the screen behind it', () => {
    const idle = { name: 'data', exporting: 'idle', importing: { status: 'idle' } };
    const exporting = run([go('data'), { type: 'export', state: 'saving' }, expand]);
    const after = run([{ type: 'export', state: 'saved' }, back], exporting);
    expect(after.screen).toEqual(idle);
    const chosen: AppAction = { type: 'import', state: { ...file, status: 'ready' } };
    expect(run([go('data'), chosen, expand, back]).screen).toEqual(idle);
    const failedToApply: AppAction = { type: 'applying', step: 'failed' };
    expect(run([go('intake'), failedToApply, expand, back]).screen).toEqual({
      name: 'intake',
      applying: 'idle',
    });
  });

  it('has no use for the keys of the screen behind it', () => {
    const page = run([go('review'), { type: 'reveal' }, expand]);
    expect(openCard(page)).toBeNull();
    for (const type of ['cover', 'focus', 'reveal', 'hint'] as const) {
      expect(press(page, { type })).toBe(page);
    }
  });
});

describe('topics', () => {
  const mapped = listed(sampleTopic(1));
  const unmapped = listed(sampleTopic(2, { map: null }));
  const elsewhere = listed(sampleTopic(3, { subjectId: other.id }));
  const topics = [elsewhere, mapped, unmapped];
  const own = studySubject(newSubject('Ekonomia', { pl: 'Opis', en: 'Text' }, []));
  const changed = (next: readonly ListedTopic[]): AppAction => ({
    type: 'topics-changed',
    topics: next,
  });
  const openTopic = (digit: number): AppAction => ({ type: 'open-topic', topicId: topicId(digit) });
  const openMap: AppAction = { type: 'open-topic-map', topicId: mapped.id };
  const panel = (next: TopicsPanel | null): AppAction => ({ type: 'topics-panel', panel: next });
  const deleting: TopicsPanel = { type: 'confirm', question: 'delete-topic' };
  const adding: TopicsPanel = { type: 'form', topicId: null };
  const withTopics = run([changed(topics)]);
  const start = (actions: readonly AppAction[]) => run(actions, withTopics);
  const onTopics = (openId: string | null, shown: TopicsPanel | null = null) => ({
    name: 'topics',
    openId,
    panel: shown,
  });
  const withMap = (madeAt: number, nodes = mapped.map?.set.subject.mindMap.nodes ?? []) => {
    const map = sampleTopicMap(1, undefined, madeAt);
    const { set } = map;
    const subject = { ...set.subject, mindMap: { nodes } };
    return { ...mapped, map: { ...map, set: { ...set, subject } } };
  };

  it('open the first topic of the subject on arrival, and none when there is none', () => {
    expect(start([learn(subject), go('topics')]).screen).toEqual(onTopics(mapped.id));
    expect(start([learn(other), go('topics')]).screen).toEqual(onTopics(elsewhere.id));
    expect(run([go('topics')]).screen).toEqual(onTopics(null));
  });

  it('keep the open topic when their tab is pressed again', () => {
    const second = start([go('topics'), openTopic(2)]);
    expect(run([go('topics')], second)).toBe(second);
  });

  it('are the first screen of a subject that has only its name', () => {
    const state = run([{ type: 'reload', saved: { ...session.saved, subjects: [own, subject] } }]);
    expect(run([learn(own)], state).screen).toEqual(onTopics(null));
    expect(run([learn(own), go('map')], state).screen.name).toBe('map');
    expect(run([learn(subject)], state).screen.name).toBe('map');
  });

  it('open for a new subject as soon as it is saved', () => {
    const created: AppAction = {
      type: 'subject-created',
      saved: { ...session.saved, subjects: [subject, own, other] },
      subjectId: own.id,
    };
    const state = run([go('new-subject'), created]);
    expect(state.screen).toEqual(onTopics(null));
    expect(state.learning?.subject).toEqual(own);
    expect(isActive(state, { subject: own })).toBe(true);
    const left = run([go('new-subject'), go('calendar'), created]);
    expect(left.screen).toEqual({ name: 'calendar' });
    expect(left.session.saved.subjects).toContain(own);
  });

  it('open their map on the canvas of the app, under the name the topic has now', () => {
    const renamed = { ...mapped, label: '', title: 'Nowa nazwa' };
    const state = start([changed([renamed]), go('topics'), openMap]);
    expect(state.screen).toEqual({ name: 'map', isFull: false });
    expect(state.learning).toMatchObject({
      topicId: mapped.id,
      subject: { id: mapSubjectId(mapped.id), title: { pl: 'Nowa nazwa', en: 'Nowa nazwa' } },
      map: { selectedId: 'root' },
    });
    expect(state.learning?.subject.mindMap.nodes[0]?.label.pl).toBe('Nowa nazwa');
    const withoutMap = start([go('topics'), openTopic(2)]);
    expect(run([{ type: 'open-topic-map', topicId: unmapped.id }], withoutMap)).toBe(withoutMap);
  });

  it('keep the row of the subject active while a map of theirs is open', () => {
    for (const actions of [[], [go('review')], [go('glossary')]]) {
      const state = start([go('topics'), openMap, ...actions]);
      expect(isActive(state, { subject })).toBe(true);
      expect(isActive(state, { subject: other })).toBe(false);
      expect(ownerOf(state)).toEqual(subject);
      expect(state.learning?.topicId).toBe(mapped.id);
    }
  });

  it('are where Back and the tab lead from a map of theirs, with its topic open', () => {
    const second = { ...unmapped, map: sampleTopicMap(2) };
    const map = start([
      changed([mapped, second]),
      go('topics'),
      { type: 'open-topic-map', topicId: second.id },
    ]);
    for (const actions of [[], [go('review')], [go('glossary')]]) {
      for (const leave of [{ type: 'back' } as const, go('topics')]) {
        const state = run([...actions, leave], map);
        expect(state.screen).toEqual(onTopics(second.id));
        expect(state.learning).toMatchObject({ topicId: null, subject: { id: subject.id } });
      }
    }
    const read = run([{ type: 'read-topic', topic }, { type: 'back' }], map);
    expect(read.screen.name).toBe('map');
    expect(read.learning?.topicId).toBe(second.id);
  });

  it('have the assessments behind them, and so does the map of the subject', () => {
    expect(start([go('topics'), { type: 'back' }]).screen.name).toBe('assessments');
    expect(start([go('map'), { type: 'back' }]).screen.name).toBe('assessments');
  });

  it('start the map of the subject from its row after a map of a topic', () => {
    const state = start([go('topics'), openMap, go('calendar'), learn(subject)]);
    expect(state.screen).toEqual({ name: 'map', isFull: false });
    expect(state.learning).toMatchObject({ topicId: null, subject: { id: subject.id } });
  });

  it('close the chat, then what is open on them, then themselves with Escape', () => {
    for (const shown of [adding, deleting]) {
      let state = start([go('topics'), openTopic(2), panel(shown), openChat]);
      state = pressEscape(state);
      expect(state.chat.isOpen).toBe(false);
      expect(state.screen).toEqual(onTopics(unmapped.id, shown));
      state = pressEscape(state);
      expect(state.screen).toEqual(onTopics(unmapped.id));
      expect(pressEscape(state).screen).toEqual({ name: 'assessments' });
    }
  });

  it('close a map of theirs with Escape like any other: the branch, then the screen', () => {
    const nodes = [...(mapped.map?.set.subject.mindMap.nodes ?? []), speed];
    const focused = start([
      changed([withMap(200, nodes)]),
      go('topics'),
      openMap,
      onMap({ type: 'select', nodeId: 'motion' }),
      onMap({ type: 'toggle-focus' }),
    ]);
    expect(focused.learning?.map.focusId).not.toBeNull();
    const whole = pressEscape(focused);
    expect(whole.screen.name).toBe('map');
    expect(pressEscape(whole).screen.name).toBe('assessments');
  });

  it('close the form and the question when another topic opens or the student leaves', () => {
    const asking = start([go('topics'), panel(deleting)]);
    expect(run([openTopic(2)], asking).screen).toEqual(onTopics(unmapped.id));
    expect(run([go('calendar'), go('topics')], asking).screen).toEqual(onTopics(mapped.id));
    const page = run([openChat, { type: 'open-professor' }, { type: 'back' }], asking);
    expect(page.screen).toEqual(onTopics(mapped.id));
    expect(run([panel(adding)], page).screen).toEqual(onTopics(mapped.id, adding));
  });

  it('open the next topic after one is deleted, then the one before, then none', () => {
    const third = listed(sampleTopic(4));
    const all = start([changed([mapped, unmapped, third]), go('topics'), openTopic(2)]);
    const deleted = run([panel(deleting), changed([mapped, third])], all);
    expect(deleted.screen).toEqual(onTopics(third.id));
    const last = run([panel(deleting), changed([mapped])], deleted);
    expect(last.screen).toEqual(onTopics(mapped.id));
    expect(run([changed([])], last).screen).toEqual(onTopics(null));
  });

  it('keep what is open when something else about them changes', () => {
    const editing = start([go('topics'), panel({ type: 'form', topicId: mapped.id })]);
    expect(run([changed([unmapped, mapped])], editing).screen).toEqual(editing.screen);
  });

  it('do not redraw an open map when another topic changes', () => {
    const map = start([go('topics'), openMap, onMap({ type: 'select', nodeId: 'motion' })]);
    const state = run([changed([withMap(200), { ...unmapped, title: 'Inny' }])], map);
    expect(state.learning).toBe(map.learning);
  });

  it('bring a new map under the selected point, and start anew when the point is gone', () => {
    const map = start([go('topics'), openMap, onMap({ type: 'select', nodeId: 'motion' })]);
    const again = run([changed([withMap(300)])], map);
    expect(again.learning).not.toBe(map.learning);
    expect(again.learning).toMatchObject({ topicId: mapped.id, map: { selectedId: 'motion' } });
    const root = withMap(300).map.set.subject.mindMap.nodes.slice(0, 1);
    const fewer = run([changed([withMap(300, root)])], map);
    expect(fewer.learning).toMatchObject({ topicId: mapped.id, map: { selectedId: 'root' } });
  });

  it('start an open exercise anew when its map was replaced', () => {
    const exercise = start([go('topics'), openMap, { type: 'open-exercises' }]);
    const { screen } = run([changed([withMap(300)])], exercise);
    expect(screen).toMatchObject({ name: 'exercise', exercise: { attempt: null } });
  });

  it('lead to the subject when a map that was open is gone', () => {
    const map = start([go('topics'), openMap]);
    for (const left of [[{ ...mapped, map: null }], [unmapped]]) {
      const state = run([changed(left)], map);
      expect(state.learning).toMatchObject({ topicId: null, subject: { id: subject.id } });
    }
  });

  it('keep an open map through an import, and its place on the map', () => {
    const map = start([
      go('topics'),
      openMap,
      onMap({ type: 'select', nodeId: 'motion' }),
      go('data'),
    ]);
    const { saved } = map.session;
    const kept = run([{ type: 'reload', saved: { ...saved, topics: [withMap(300)] } }], map);
    expect(kept.learning).toMatchObject({ topicId: mapped.id, map: { selectedId: 'motion' } });
    const gone = run([{ type: 'reload', saved: { ...saved, topics: [] } }], map);
    expect(gone.learning).toMatchObject({ topicId: null, subject: { id: subject.id } });
  });

  it('give the chat the open map as a choice, only while it is about that map', () => {
    const map = start([go('topics'), openMap, openChat, go('calendar')]);
    const ids = (state: ReadyState) => chatSubjects(state).map(({ id }) => id);
    expect(ids(map)).toEqual([subject.id, other.id, mapSubjectId(mapped.id)]);
    const chosen = run([{ type: 'choose-chat-subject', subject: other }], map);
    expect(chosen.learning).toMatchObject({ topicId: null, subject: { id: other.id } });
    expect(ids(chosen)).toEqual([subject.id, other.id]);
  });

  it('save a rating on a map of theirs under its own id', () => {
    const map = start([
      go('topics'),
      openMap,
      onMap({ type: 'toggle-cover' }),
      onMap({ type: 'activate', nodeId: 'motion' }),
    ]);
    const { saved } = rate(map).session;
    expect(saved.progress).toMatchObject([{ subjectId: mapSubjectId(mapped.id) }]);
  });
});

describe('the open-ended test', () => {
  const mapped = listed(sampleTopic(1));
  const withTopics = run([{ type: 'topics-changed', topics: [mapped] }]);
  const saved = sampleOpenTest(1, { subjectId: subject.id });
  const quit: OpenTestPanel = { type: 'quit' };
  const reading: OpenTestPanel = { type: 'test', id: saved.id };
  const panel = (next: OpenTestPanel | null): AppAction => ({
    type: 'open-test-panel',
    panel: next,
  });
  const setup = (change: Partial<OpenTestSetup>): AppAction => ({
    type: 'open-test-setup',
    change,
  });
  const onTest = (scopeId: string | null = null, shown: OpenTestPanel | null = null) => ({
    name: 'open-test',
    scopeId,
    count: 3,
    panel: shown,
  });

  it('starts with the whole subject and keeps what the student chooses', () => {
    const state = run([learn(subject), go('open-test')]);
    expect(state.screen).toEqual(onTest());
    const chosen = run([setup({ count: 10 }), setup({ scopeId: 'kb:motion' })], state);
    expect(chosen.screen).toEqual({ ...onTest('kb:motion'), count: 10 });
    expect(run([go('open-test')], chosen)).toBe(chosen);
    expect(isActive(chosen, { subject })).toBe(true);
    const elsewhere = run([go('calendar')]);
    expect(run([setup({ count: 5 }), panel(quit)], elsewhere)).toEqual(elsewhere);
  });

  it('is about the topic when it is opened from the map of that topic', () => {
    const map: AppAction = { type: 'open-topic-map', topicId: mapped.id };
    const state = run([go('topics'), map, go('open-test')], withTopics);
    expect(state.screen).toEqual(onTest(courseScope(mapped.id)));
    expect(state.learning).toMatchObject({ topicId: null, subject: { id: subject.id } });
    expect(run([{ type: 'back' }], state).screen).toEqual({ name: 'assessments' });
  });

  it('closes the chat, then what is open on it, then itself with Escape', () => {
    for (const shown of [quit, reading]) {
      let state = pressEscape(run([go('open-test'), panel(shown), openChat]));
      expect(state.screen).toEqual(onTest(null, shown));
      state = pressEscape(state);
      expect(state.screen).toEqual(onTest());
      expect(pressEscape(state).screen).toEqual({ name: 'assessments' });
    }
  });

  it('opens a test that was just saved', () => {
    const earlier = sampleOpenTest(2, { subjectId: subject.id });
    const before = run([
      { type: 'open-test-saved', test: earlier },
      learn(subject),
      go('open-test'),
    ]);
    const state = run([{ type: 'open-test-saved', test: saved }], before);
    expect(state.screen).toEqual(onTest(null, reading));
    expect(state.session.saved.openTests).toEqual([saved, earlier]);
    const again = run([{ type: 'open-test-saved', test: saved }], state);
    expect(again.session.saved.openTests).toEqual([saved, earlier]);
  });

  it('only adds a saved test to the history when the student is elsewhere by then', () => {
    for (const actions of [[go('calendar')], [learn(other), go('open-test')]]) {
      const before = run(actions);
      const state = run([{ type: 'open-test-saved', test: saved }], before);
      expect(state.screen).toEqual(before.screen);
      expect(state.session.saved.openTests).toEqual([saved]);
    }
  });

  it('is still open behind the page of the Master, but does not ask about leaving again', () => {
    for (const [shown, after] of [
      [reading, reading],
      [quit, null],
    ] as const) {
      const state = run([
        go('open-test'),
        panel(shown),
        { type: 'open-professor' },
        { type: 'back' },
      ]);
      expect(state.screen).toEqual(onTest(null, after));
    }
  });
});

describe('data', () => {
  it('ignores an export that ends after the user left', () => {
    const state = run([
      go('data'),
      { type: 'export', state: 'saving' },
      go('assessments'),
      { type: 'export', state: 'saved' },
    ]);
    expect(state.screen).toEqual({ name: 'assessments' });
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
