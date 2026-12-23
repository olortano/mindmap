import {
  type Card,
  cardIdOfNode,
  reviewCardsOf,
  reviewQueue,
  topicCardId,
} from '../domain/cards/cards';
import { type ListedTopic, type TopicMap, topicName } from '../domain/course/topic';
import type { ExerciseAttempt, GradedAnswer } from '../domain/exercises/attempt';
import type { IntakeDraft } from '../domain/kb-intake/intake-draft';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { outlineOf } from '../domain/knowledge/outline';
import type { LocalizedText, Subject, Topic } from '../domain/knowledge/subject';
import type { OpenTest } from '../domain/open-test/open-test';
import { applyChange, type Organizer, type OrganizerEntry } from '../domain/organizer/entry';
import { type CardProgress, progressOf } from '../domain/progress/card-progress';
import type { ProviderSettings } from '../domain/tutor/provider';
import type { TutorChange } from '../domain/tutor/thread';
import { isSaving } from './calendar-panel';
import type { ExportState, ImportState } from './data-transfer';
import {
  type ExerciseAction,
  type ExerciseState,
  startExercises,
  updateExercise,
  withAttempt,
} from './exercise-state';
import {
  isCovered,
  itemOf,
  type MapAction,
  type MapState,
  moveOn,
  startMap,
  updateMap,
  visibleOutline,
  withCoverStep,
} from './map-state';
import { courseScope } from './open-test-scope';
import {
  type EntryChange,
  leaveOrganizer,
  type OrganizerAction,
  type OrganizerState,
  startOrganizer,
  updateOrganizer,
  withChange,
  withFailedChange,
  withImport,
} from './organizer-state';
import { COURSE_TABS, GROUND, type Place, placeAt, type Section, VIEWS } from './sections';
import type { Preference, SavedData, Session } from './session';
import type { Shortcut } from './shortcuts';
import {
  changeTutorSubject,
  openTutor,
  startTutor,
  type TutorAction,
  type TutorScreen,
  type TutorView,
  updateTutor,
  withImportedProvider,
  withTutorChanges,
} from './tutor-state';

/** `recall` hides the explanation; in every later step it is open. */
export type StudyStep = 'recall' | 'open' | 'saving' | 'failed';
/** `done` stays until the next change of the draft. */
export type ApplyStep = 'idle' | 'saving' | 'failed' | 'done';
export type ReviewStep = 'front' | 'back' | 'saving' | 'failed';

/** What is open on top of the topics. A confirm is always about the open topic. */
export type TopicsPanel =
  /** Null adds a new topic. */
  | { readonly type: 'form'; readonly topicId: string | null }
  | { readonly type: 'confirm'; readonly question: 'delete-topic' }
  | {
      readonly type: 'confirm';
      readonly question: 'replace-map';
      readonly madeBy: TopicMap['madeBy'];
    };

/** What is open on top of the open-ended test: a saved test, or the question before leaving one. */
export type OpenTestPanel =
  { readonly type: 'test'; readonly id: string } | { readonly type: 'quit' };

export interface OpenTestSetup {
  /** From `open-test-scope.ts`. Null is the whole subject. */
  readonly scopeId: string | null;
  readonly count: number;
}

const OPEN_TEST_COUNT = 3;

type BaseScreen =
  | { readonly name: 'assessments' }
  | { readonly name: 'calendar' }
  | { readonly name: 'new-subject' }
  | { readonly name: 'map'; readonly isFull: boolean }
  | {
      readonly name: 'topics';
      /** Null when the subject has no topics yet. */
      readonly openId: string | null;
      readonly panel: TopicsPanel | null;
    }
  /** The test itself is in `useOpenTests`, so that it waits while the student is elsewhere. */
  | ({ readonly name: 'open-test'; readonly panel: OpenTestPanel | null } & OpenTestSetup)
  | { readonly name: 'study'; readonly topic: Topic; readonly step: StudyStep }
  | {
      readonly name: 'review';
      readonly queue: readonly Card[];
      readonly done: number;
      readonly step: ReviewStep;
    }
  /** Null when the subject has no exercises. */
  | { readonly name: 'exercise'; readonly exercise: ExerciseState | null }
  | { readonly name: 'intake'; readonly applying: ApplyStep }
  | { readonly name: 'glossary'; readonly termId: string | null }
  | { readonly name: 'data'; readonly exporting: ExportState; readonly importing: ImportState };

export type Screen =
  | BaseScreen
  /** The chat on a page of its own. `Chat.isOpen` is true here, so the conversation stays live. */
  | { readonly name: 'professor'; readonly behind: BaseScreen };

export type Notice =
  | { readonly type: 'reviewed'; readonly name: LocalizedText; readonly progress: CardProgress }
  | { readonly type: 'setting-not-saved' }
  /** A change of a deadline failed after the user had left the screens that show it. */
  | { readonly type: 'change-not-saved' };

export interface Learning {
  readonly subject: StudySubject;
  readonly map: MapState;
  /** The course topic whose map this is, or null for a subject of its own. */
  readonly topicId: string | null;
}

/** Over every screen or on its own page, about the subject being learned. */
export interface Chat {
  readonly isOpen: boolean;
  readonly tutor: TutorScreen;
}

export interface ReadyState {
  readonly status: 'ready';
  readonly session: Session;
  readonly learning: Learning | null;
  readonly screen: Screen;
  /** Shared by the assessments and the calendar. */
  readonly organizer: OrganizerState;
  readonly chat: Chat;
  readonly notice: Notice | null;
}

export type AppState = { readonly status: 'opening' } | { readonly status: 'error' } | ReadyState;

type NavigationAction =
  | { readonly type: 'go'; readonly section: Section; readonly now: number }
  /** A row of the sidebar or its key. The active one leads back to the ground. */
  | { readonly type: 'choose-place'; readonly place: Place; readonly now: number }
  | { readonly type: 'choose-chat-subject'; readonly subject: StudySubject }
  | { readonly type: 'read-topic'; readonly topic: Topic }
  | { readonly type: 'show-term'; readonly termId: string }
  | { readonly type: 'open-exercises' }
  | { readonly type: 'open-topic'; readonly topicId: string }
  | { readonly type: 'topics-panel'; readonly panel: TopicsPanel | null }
  | { readonly type: 'open-topic-map'; readonly topicId: string }
  | { readonly type: 'open-test-setup'; readonly change: Partial<OpenTestSetup> }
  | { readonly type: 'open-test-panel'; readonly panel: OpenTestPanel | null }
  | { readonly type: 'open-professor' }
  | { readonly type: 'back' };

export type AppAction =
  | { readonly type: 'open' }
  | { readonly type: 'opened'; readonly session: Session }
  | { readonly type: 'open-failed' }
  | { readonly type: 'choose'; readonly preference: Preference }
  | { readonly type: 'setting-not-saved' }
  | NavigationAction
  | { readonly type: 'open-chat'; readonly view: TutorView }
  | { readonly type: 'close-chat' }
  | { readonly type: 'full-screen'; readonly isFull: boolean }
  | { readonly type: 'map'; readonly action: MapAction }
  | { readonly type: 'reveal' }
  | { readonly type: 'rating'; readonly step: 'saving' | 'failed' }
  | { readonly type: 'reviewed'; readonly progress: CardProgress }
  | { readonly type: 'exercise'; readonly action: ExerciseAction }
  | { readonly type: 'answered'; readonly graded: GradedAnswer }
  | { readonly type: 'organizer'; readonly action: OrganizerAction }
  | { readonly type: 'organizer-changed'; readonly change: EntryChange }
  | { readonly type: 'organizer-not-changed'; readonly change: EntryChange }
  | {
      readonly type: 'entries-imported';
      readonly entries: readonly OrganizerEntry[];
      readonly isComplete: boolean;
    }
  | { readonly type: 'export'; readonly state: ExportState }
  | { readonly type: 'import'; readonly state: ImportState }
  | { readonly type: 'reload'; readonly saved: SavedData }
  | { readonly type: 'topics-changed'; readonly topics: readonly ListedTopic[] }
  /** Shows the saved test, unless the student has gone elsewhere. */
  | { readonly type: 'open-test-saved'; readonly test: OpenTest }
  /** Opens the topics of the new subject, unless the student has gone elsewhere. */
  | { readonly type: 'subject-created'; readonly saved: SavedData; readonly subjectId: string }
  /** The next version of the draft, or null after it was deleted. */
  | { readonly type: 'intake-draft-changed'; readonly draft: IntakeDraft }
  | { readonly type: 'applying'; readonly step: 'saving' | 'failed' }
  /** Opens the applied subject on the map and in the review, without leaving the screen. */
  | {
      readonly type: 'study-set-applied';
      readonly saved: SavedData;
      readonly subjectId: string;
    }
  | TutorUpdate
  | { readonly type: 'provider-saved'; readonly provider: ProviderSettings };

/** What the Tutor's requests report back, also after the student has closed the chat. */
export type TutorUpdate =
  | { readonly type: 'tutor'; readonly action: TutorAction }
  /** Saved in SQLite, in this order. */
  | { readonly type: 'tutor-changed'; readonly changes: readonly TutorChange[] }
  /** A wrong quiz answer, saved as a review of the term's card. */
  | { readonly type: 'tutor-reviewed'; readonly progress: CardProgress };

export function updateApp(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'open':
      return { status: 'opening' };
    case 'open-failed':
      return { status: 'error' };
    case 'opened':
      return {
        status: 'ready',
        session: action.session,
        learning: startLearning(action.session.saved.subjects[0]),
        screen: { name: GROUND },
        organizer: startOrganizer(),
        chat: { isOpen: false, tutor: startTutor(action.session.saved.tutor.provider) },
        notice: null,
      };
  }
  if (state.status !== 'ready') return state;
  const { session, screen, learning, chat } = state;

  switch (action.type) {
    case 'choose':
      return withSaved(state, { ...session.saved, ...action.preference });
    case 'setting-not-saved':
      return { ...state, notice: { type: 'setting-not-saved' } };
    case 'open-chat':
      return openChat(state, action.view);
    case 'close-chat': {
      if (!chat.isOpen || chat.tutor.exchange.step === 'saving') return state;
      const closed = { ...state, chat: { ...chat, isOpen: false } };
      return screen.name === 'professor' ? showScreen(closed, { name: GROUND }) : closed;
    }
    case 'full-screen':
      if (screen.name !== 'map' || screen.isFull === action.isFull) return state;
      return { ...state, screen: { name: 'map', isFull: action.isFull } };
    case 'reload': {
      const before = session.saved.tutor.provider;
      const reloaded = withLearning(
        withSaved(state, {
          ...action.saved,
          locale: session.saved.locale ?? action.saved.locale,
          theme: session.saved.theme ?? action.saved.theme,
          singleKeys: session.saved.singleKeys ?? action.saved.singleKeys,
          // An import has no draft in it, and the last edit may still be on its way to the database.
          intakeDraft: session.saved.intakeDraft,
        }),
        refresh(learning, session.saved, action.saved),
      );
      return withTutor(reloaded, (tutor) =>
        withImportedProvider(tutor, before, action.saved.tutor.provider),
      );
    }
    case 'topics-changed':
      return withTopics(state, action.topics);
    case 'open-test-saved': {
      const { test } = action;
      const others = session.saved.openTests.filter(({ id }) => id !== test.id);
      const next = withSaved(state, { ...session.saved, openTests: [test, ...others] });
      const isShown = screen.name === 'open-test' && learning?.subject.id === test.subjectId;
      return isShown
        ? { ...next, screen: { ...screen, panel: { type: 'test', id: test.id } } }
        : next;
    }
    case 'subject-created': {
      const { saved, subjectId } = action;
      const reloaded = updateApp(state, { type: 'reload', saved });
      const created = saved.subjects.find(({ id }) => id === subjectId);
      if (reloaded.status !== 'ready' || screen.name !== 'new-subject') return reloaded;
      if (created === undefined) return reloaded;
      return showTopics(withLearning(reloaded, startLearning(created)), null);
    }
    case 'intake-draft-changed':
      return withApplyStep(
        withSaved(state, { ...session.saved, intakeDraft: action.draft }),
        screen.name === 'intake' && screen.applying === 'saving' ? 'saving' : 'idle',
      );
    case 'applying':
      return withApplyStep(state, action.step);
    case 'study-set-applied': {
      const { saved, subjectId } = action;
      // `reload` keeps the draft of the session, and this one now carries the time it was applied.
      const { intakeDraft } = saved;
      const changed = withSaved(state, { ...session.saved, intakeDraft });
      const reloaded = updateApp(changed, { type: 'reload', saved });
      if (reloaded.status !== 'ready') return reloaded;
      const applied = saved.subjects.find(({ id }) => id === subjectId);
      const isOpen = learning?.subject.id === subjectId;
      return withApplyStep(
        isOpen ? reloaded : withLearning(reloaded, startLearning(applied)),
        'done',
      );
    }
    case 'map':
      return updateMapOf(state, (map, subject) =>
        updateMap(map, action.action, outlineOf(subject)),
      );
    case 'reveal':
      if (screen.name === 'map')
        return updateApp(state, { type: 'map', action: { type: 'reveal' } });
      if (screen.name === 'study' && screen.step === 'recall') {
        return { ...state, screen: { ...screen, step: 'open' } };
      }
      if (screen.name === 'review' && screen.step === 'front' && screen.queue.length > 0) {
        return { ...state, screen: { ...screen, step: 'back' }, notice: null };
      }
      return state;
    case 'rating':
      if (screen.name === 'study' || screen.name === 'review') {
        return { ...state, screen: { ...screen, step: action.step } };
      }
      return updateMapOf(state, (map) => withCoverStep(map, action.step));
    case 'reviewed':
      return afterReview(state, action.progress);
    case 'exercise':
      return updateExerciseOf(state, (exercise, subject) =>
        updateExercise(exercise, action.action, subject, attemptsOf(state, subject)),
      );
    case 'answered': {
      const { attempt, topic, card } = action.graded;
      const reviewed = withReviews(state, card === null ? [topic] : [topic, card]);
      const { saved } = reviewed.session;
      return updateExerciseOf(
        withSaved(reviewed, { ...saved, attempts: [...saved.attempts, attempt] }),
        (exercise) => withAttempt(exercise, attempt),
      );
    }
    case 'organizer':
      return updateOrganizerOf(state, (organizer) => updateOrganizer(organizer, action.action));
    case 'organizer-changed': {
      const { saved } = session;
      const organizer = applyChange(saved.organizer, action.change);
      return updateOrganizerOf(withSaved(state, { ...saved, organizer }), (shown) =>
        withChange(shown, action.change, saved.organizer),
      );
    }
    case 'organizer-not-changed': {
      const next = updateOrganizerOf(state, (shown) => withFailedChange(shown, action.change));
      return isOrganizerScreen(screen) ? next : { ...next, notice: { type: 'change-not-saved' } };
    }
    case 'entries-imported': {
      const { saved } = session;
      const { entries, isComplete } = action;
      const organizer = entries.reduce<Organizer>(
        (all, entry) => applyChange(all, { type: 'save-entry', entry }),
        saved.organizer,
      );
      return updateOrganizerOf(withSaved(state, { ...saved, organizer }), (shown) =>
        withImport(shown, entries, isComplete),
      );
    }
    case 'tutor':
      return withTutor(state, (tutor) => updateTutor(tutor, action.action));
    case 'tutor-changed':
      return withSaved(state, {
        ...session.saved,
        tutor: withTutorChanges(session.saved.tutor, action.changes),
      });
    case 'tutor-reviewed':
      return withReviews(state, [action.progress]);
    case 'provider-saved':
      return withSaved(state, {
        ...session.saved,
        tutor: { ...session.saved.tutor, provider: action.provider },
      });
    case 'export':
      return screen.name === 'data'
        ? { ...state, screen: { ...screen, exporting: action.state } }
        : state;
    case 'import':
      if (screen.name !== 'data') return state;
      if (screen.importing.status === 'importing' && !endsImport(action.state)) return state;
      return { ...state, screen: { ...screen, importing: action.state } };
    default:
      // Leaving mid-write would hide whether it worked.
      return isWriting(state) ? state : navigate(state, action);
  }
}

/** Checking another file can end while an import is running, and must not unlock the screen. */
function endsImport(next: ImportState): boolean {
  return next.status === 'done' || (next.status === 'failed' && next.during === 'import');
}

function navigate(state: ReadyState, action: NavigationAction): ReadyState {
  const { screen, learning, session } = state;
  const show = (next: Screen) => showScreen(state, next);
  const learn = (subject: StudySubject): Learning | null =>
    learning?.subject.id === subject.id ? learning : startLearning(subject);
  switch (action.type) {
    case 'choose-place': {
      const { place, now } = action;
      if (isActive(state, place)) return navigate(state, { type: 'go', section: GROUND, now });
      if (typeof place === 'string') return navigate(state, { type: 'go', section: place, now });
      return enterSubject(withLearning(state, learn(place.subject)), place.subject);
    }
    case 'choose-chat-subject': {
      if (isCourseScreen(screen)) return state;
      const chosen = learn(action.subject);
      return chosen === learning ? state : withLearning(leaveSubject(state), chosen);
    }
    case 'read-topic': {
      if (learning === null) return state;
      const { topic } = action;
      const progress = progressOf(session.saved.progress, learning.subject.id);
      const step = progress.has(topicCardId(topic.id)) ? 'recall' : 'open';
      return show({ name: 'study', topic, step });
    }
    case 'show-term':
      return show({ name: 'glossary', termId: action.termId });
    case 'open-exercises':
      if (learning === null || screen.name === 'exercise') return state;
      return show({
        name: 'exercise',
        exercise: startExercises(learning.subject, attemptsOf(state, learning.subject)),
      });
    case 'open-topic':
      if (screen.name !== 'topics') return state;
      return { ...state, screen: { ...screen, openId: action.topicId, panel: null } };
    case 'topics-panel':
      return screen.name === 'topics'
        ? { ...state, screen: { ...screen, panel: action.panel } }
        : state;
    case 'open-test-setup':
      return screen.name === 'open-test'
        ? { ...state, screen: { ...screen, ...action.change } }
        : state;
    case 'open-test-panel':
      return screen.name === 'open-test'
        ? { ...state, screen: { ...screen, panel: action.panel } }
        : state;
    case 'open-topic-map': {
      const topic = session.saved.topics.find(({ id }) => id === action.topicId);
      const subject = topic && mapSubjectOf(topic);
      if (topic === undefined || subject === undefined) return state;
      const isLearned = learning?.topicId === topic.id;
      return withLearning(
        show({ name: 'map', isFull: false }),
        isLearned ? learning : startLearning(subject, topic.id),
      );
    }
    case 'open-professor': {
      if (screen.name === 'professor') return state;
      const opened = show({ name: 'professor', behind: withoutResults(screen) });
      return state.chat.isOpen ? opened : openChat(opened, 'chat');
    }
    case 'back': {
      const behind = screenBehind(state);
      if (behind?.name === 'topics' && learning?.topicId != null) {
        return leaveTopicMap(state, learning.topicId);
      }
      return behind === null ? state : show(behind);
    }
    case 'go': {
      const { section, now } = action;
      if (!isAvailable(state, section)) return state;
      const isFinished = screen.name === 'review' && screen.queue.length === 0;
      if (screen.name === section && !isFinished) return state;
      switch (section) {
        case 'assessments':
        case 'calendar':
        case 'new-subject':
          return show({ name: section });
        case 'topics':
          return learning?.topicId == null
            ? showTopics(state, null)
            : leaveTopicMap(state, learning.topicId);
        case 'open-test': {
          const topicId = learning?.topicId ?? null;
          return showScreen(topicId === null ? state : withOwner(state), {
            name: section,
            scopeId: topicId === null ? null : courseScope(topicId),
            count: OPEN_TEST_COUNT,
            panel: null,
          });
        }
        case 'map':
          return show({ name: section, isFull: false });
        case 'intake':
          return show({ name: section, applying: 'idle' });
        case 'glossary':
          return show({ name: 'glossary', termId: null });
        case 'data':
          return show({ name: 'data', exporting: 'idle', importing: { status: 'idle' } });
        case 'review':
          return show({ name: 'review', queue: dueCards(state, now), done: 0, step: 'front' });
      }
    }
  }
}

/** A subject that has only its name so far starts with its topics, because its map is empty. */
function enterSubject(state: ReadyState, { mindMap, topics }: Subject): ReadyState {
  const isEmpty = mindMap.nodes.length === 1 && topics.length === 0;
  return isEmpty ? showTopics(state, null) : showScreen(state, { name: 'map', isFull: false });
}

function showTopics(state: ReadyState, openId: string | null): ReadyState {
  const [first] = topicsOf(state);
  return showScreen(state, { name: 'topics', openId: openId ?? first?.id ?? null, panel: null });
}

function leaveTopicMap(state: ReadyState, topicId: string): ReadyState {
  return showTopics(withOwner(state), topicId);
}

function withOwner(state: ReadyState): ReadyState {
  return withLearning(state, startLearning(ownerOf(state) ?? undefined));
}

/** The subject whose row in the sidebar is active: for the map of a topic, that of the topic. */
export function ownerOf({ session, learning }: ReadyState): StudySubject | null {
  if (learning === null || learning.topicId === null) return learning?.subject ?? null;
  return ownerIn(session.saved, learning.topicId) ?? null;
}

function ownerIn({ subjects, topics }: SavedData, topicId: string): StudySubject | undefined {
  const topic = topics.find(({ id }) => id === topicId);
  return subjects.find(({ id }) => id === topic?.subjectId);
}

/** In the order that the student gave them. */
export function topicsOf(state: ReadyState): readonly ListedTopic[] {
  const owner = ownerOf(state);
  return state.session.saved.topics.filter(({ subjectId }) => subjectId === owner?.id);
}

/** What the chat can be about. The map of a topic is a choice only while it is the current one. */
export function chatSubjects({ session, learning }: ReadyState): readonly StudySubject[] {
  const { subjects } = session.saved;
  return learning === null || learning.topicId === null
    ? subjects
    : [...subjects, learning.subject];
}

/** Under the name that the topic has now, which may be newer than its map. */
function mapSubjectOf(topic: ListedTopic): StudySubject | undefined {
  if (topic.map === null) return undefined;
  const { subject, flashcards } = topic.map.set;
  const name = topicName(topic);
  const title: LocalizedText = { pl: name, en: name };
  const nodes = subject.mindMap.nodes.map((node) =>
    node.parentId === null ? { ...node, label: title } : node,
  );
  return { ...subject, title, mindMap: { nodes }, flashcards };
}

function showScreen(state: ReadyState, screen: Screen): ReadyState {
  return { ...state, screen, organizer: leaveOrganizer(state.organizer), notice: null };
}

/** An export or an import reports only to the screen that shows it, so none may wait on a hidden one. */
function withoutResults(screen: BaseScreen): BaseScreen {
  switch (screen.name) {
    case 'intake':
      return { ...screen, applying: 'idle' };
    case 'data':
      return { ...screen, exporting: 'idle', importing: { status: 'idle' } };
    case 'topics':
      return { ...screen, panel: null };
    case 'open-test':
      return screen.panel?.type === 'quit' ? { ...screen, panel: null } : screen;
    default:
      return screen;
  }
}

/** What belongs to the subject being learned must not wait on a screen once it is another one. */
function leaveSubject(state: ReadyState): ReadyState {
  const { screen } = state;
  // The buttons under an applied set open the subject being learned.
  if (screen.name === 'intake' && screen.applying === 'done') return withApplyStep(state, 'idle');
  if (screen.name !== 'professor' || !isCourseScreen(screen.behind)) return state;
  return { ...state, screen: { ...screen, behind: { name: 'map', isFull: false } } };
}

function isAvailable(state: ReadyState, section: Section): boolean {
  const needsSubject = COURSE_TABS.some((tab) => tab === section);
  return !needsSubject || state.learning !== null;
}

/** Whether this row of the sidebar leads to what is on the screen now. */
export function isActive(state: ReadyState, place: Place): boolean {
  const { screen } = state;
  if (typeof place === 'string') return screen.name === place;
  return isCourseScreen(screen) && ownerOf(state)?.id === place.subject.id;
}

export type CourseScreen = Extract<
  Screen,
  { name: 'map' | 'topics' | 'open-test' | 'study' | 'review' | 'exercise' | 'glossary' }
>;

export function isCourseScreen(screen: Screen): screen is CourseScreen {
  switch (screen.name) {
    case 'map':
    case 'topics':
    case 'open-test':
    case 'study':
    case 'review':
    case 'exercise':
    case 'glossary':
      return true;
    default:
      return false;
  }
}

export function isOrganizerScreen({ name }: Screen): boolean {
  return VIEWS.some((view) => view === name);
}

/** Where "Back" leads. Null on the two views, which lie under everything else. */
export function screenBehind({ screen, learning }: ReadyState): Screen | null {
  if (isOrganizerScreen(screen)) return null;
  if (screen.name === 'professor') return screen.behind;
  if (screen.name === 'study') return { name: 'map', isFull: false };
  // The map of a topic, its review and its glossary were all opened from the topic.
  if (isCourseScreen(screen) && learning !== null && learning.topicId !== null) {
    return { name: 'topics', openId: learning.topicId, panel: null };
  }
  return { name: GROUND };
}

export function dueCards({ learning, session }: ReadyState, now: number): readonly Card[] {
  if (learning === null) return [];
  const { subject } = learning;
  const progress = progressOf(session.saved.progress, subject.id);
  return reviewQueue(reviewCardsOf(subject, progress), progress, now);
}

export interface OpenCard {
  readonly subjectId: string;
  readonly cardId: string;
  readonly name: LocalizedText;
}

export function openCard({ learning, screen }: ReadyState): OpenCard | null {
  if (learning === null) return null;
  const { subject, map } = learning;
  if (screen.name === 'study') {
    const { topic, step } = screen;
    if (step === 'recall') return null;
    return { subjectId: subject.id, cardId: topicCardId(topic.id), name: topic.title };
  }
  if (screen.name === 'review') {
    const [card] = screen.queue;
    if (card === undefined || screen.step === 'front') return null;
    return { subjectId: subject.id, cardId: card.id, name: cardName(card) };
  }
  if (screen.name !== 'map' || map.cover === null || map.cover.step === 'done') return null;
  const visible = visibleOutline(outlineOf(subject), map);
  const item = itemOf(visible, map.selectedId);
  if (item === undefined || item.parentId === null) return null;
  if (isCovered(map, visible, item.node.id) || map.cover.rated.has(item.node.id)) return null;
  const cardId = cardIdOfNode(item.node);
  return cardId === null ? null : { subjectId: subject.id, cardId, name: item.node.label };
}

export function isWriting({ screen, learning, organizer, chat }: ReadyState): boolean {
  return (
    ((screen.name === 'study' || screen.name === 'review') && screen.step === 'saving') ||
    (screen.name === 'exercise' && screen.exercise?.input === 'saving') ||
    organizer.input.name === 'saving' ||
    isSaving(organizer.panel) ||
    isSaving(organizer.form) ||
    (screen.name === 'intake' && screen.applying === 'saving') ||
    (screen.name === 'data' && screen.importing.status === 'importing') ||
    chat.tutor.exchange.step === 'saving' ||
    learning?.map.cover?.step === 'saving'
  );
}

export function actionFor(
  state: ReadyState,
  shortcut: Exclude<Shortcut, { type: 'rate' }>,
  now: number,
): AppAction | null {
  const { screen } = state;
  const onMap = (action: MapAction): AppAction | null =>
    screen.name === 'map' ? { type: 'map', action } : null;
  switch (shortcut.type) {
    case 'place': {
      const place = placeAt(shortcut.position, state.session.saved.subjects);
      return place && { type: 'choose-place', place, now };
    }
    case 'reveal':
      return { type: 'reveal' };
    case 'focus':
      return onMap({ type: 'toggle-focus' });
    case 'cover':
      return onMap({ type: 'toggle-cover' });
    case 'hint':
      return screen.name === 'exercise' ? { type: 'exercise', action: { type: 'hint' } } : null;
    case 'step':
      return onMap({ type: 'step', step: shortcut.step });
    case 'back':
      return closeTopmost(state, now);
  }
}

/** Escape closes one layer at a time, from the top. */
function closeTopmost(
  { screen, chat, learning, organizer }: ReadyState,
  now: number,
): AppAction | null {
  if (chat.isOpen) {
    if (chat.tutor.term !== null) return { type: 'tutor', action: { type: 'close-term' } };
    return { type: 'close-chat' };
  }
  if (screen.name === 'map') {
    if (learning?.map.cover != null || learning?.map.focusId != null) {
      return { type: 'map', action: { type: 'leave' } };
    }
    if (screen.isFull) return { type: 'full-screen', isFull: false };
  }
  if (screen.name === 'data' && screen.importing.status === 'ready') {
    return { type: 'import', state: { status: 'idle' } };
  }
  if (screen.name === 'calendar' && organizer.panel !== null) {
    return { type: 'organizer', action: { type: 'panel', action: { type: 'close' } } };
  }
  if (screen.name === 'assessments' && organizer.form !== null) {
    return { type: 'organizer', action: { type: 'form', action: { type: 'close' } } };
  }
  if (screen.name === 'topics' && screen.panel !== null) {
    return { type: 'topics-panel', panel: null };
  }
  if (screen.name === 'open-test' && screen.panel !== null) {
    return { type: 'open-test-panel', panel: null };
  }
  return screen.name === GROUND ? null : { type: 'go', section: GROUND, now };
}

function cardName(card: Card): LocalizedText {
  switch (card.kind) {
    case 'flashcard':
      return card.flashcard.question;
    case 'topic':
      return card.topic.title;
    case 'node':
      return card.node.label;
    case 'term':
      return card.term.term;
    case 'exercise':
      return card.exercise.title;
  }
}

function afterReview(state: ReadyState, progress: CardProgress): ReadyState {
  const card = openCard(state);
  const { screen } = state;
  if (card === null) return state;
  const reviewed: ReadyState = {
    ...withReviews(state, [progress]),
    notice: { type: 'reviewed', name: card.name, progress },
  };
  switch (screen.name) {
    case 'study':
      return { ...reviewed, screen: screenBehind(state) ?? screen };
    case 'review':
      return {
        ...reviewed,
        screen: {
          ...screen,
          queue: screen.queue.slice(1),
          done: screen.done + 1,
          step: 'front',
        },
      };
    default:
      return withMap(reviewed, (map, subject) => moveOn(map, outlineOf(subject)));
  }
}

function withReviews(state: ReadyState, reviews: readonly CardProgress[]): ReadyState {
  const { saved } = state.session;
  const others = saved.progress.filter(
    (old) =>
      !reviews.some(
        ({ subjectId, cardId }) => subjectId === old.subjectId && cardId === old.cardId,
      ),
  );
  return withSaved(state, { ...saved, progress: [...others, ...reviews] });
}

function attemptsOf({ session }: ReadyState, { id }: Subject): readonly ExerciseAttempt[] {
  return session.saved.attempts.filter(({ subjectId }) => subjectId === id);
}

function updateExerciseOf(
  state: ReadyState,
  change: (exercise: ExerciseState, subject: Subject) => ExerciseState,
): ReadyState {
  const { screen, learning } = state;
  if (screen.name !== 'exercise' || screen.exercise === null || learning === null) return state;
  const exercise = change(screen.exercise, learning.subject);
  return exercise === screen.exercise ? state : { ...state, screen: { ...screen, exercise } };
}

function updateOrganizerOf(
  state: ReadyState,
  change: (organizer: OrganizerState) => OrganizerState,
): ReadyState {
  const organizer = change(state.organizer);
  if (organizer === state.organizer) return state;
  const next = { ...state, organizer };
  return isOrganizerScreen(state.screen) ? withoutReviewNotice(next) : next;
}

function withTutor(state: ReadyState, change: (tutor: TutorScreen) => TutorScreen): ReadyState {
  const tutor = change(state.chat.tutor);
  return tutor === state.chat.tutor ? state : { ...state, chat: { ...state.chat, tutor } };
}

function openChat(state: ReadyState, view: TutorView): ReadyState {
  return { ...state, chat: { isOpen: true, tutor: openTutor(state.chat.tutor, view) } };
}

/** The chat is always about the subject being learned, so both change together. */
function withLearning(state: ReadyState, learning: Learning | null): ReadyState {
  if (learning === state.learning) return state;
  const next = { ...state, learning };
  const isSame = learning?.subject.id === state.learning?.subject.id;
  return isSame ? next : withTutor(next, changeTutorSubject);
}

type ChangeMap = (map: MapState, subject: Subject) => MapState;

function updateMapOf(state: ReadyState, change: ChangeMap): ReadyState {
  const next = withMap(state, change);
  return next === state ? state : withoutReviewNotice(next);
}

function withoutReviewNotice(state: ReadyState): ReadyState {
  return state.notice?.type === 'reviewed' ? { ...state, notice: null } : state;
}

function withMap(state: ReadyState, change: ChangeMap): ReadyState {
  if (state.learning === null) return state;
  const { subject, map } = state.learning;
  const next = change(map, subject);
  return next === map ? state : { ...state, learning: { ...state.learning, map: next } };
}

function startLearning(
  subject: StudySubject | undefined,
  topicId: string | null = null,
): Learning | null {
  return subject === undefined ? null : { subject, map: startMap(outlineOf(subject)), topicId };
}

/** The same subject or map in the fresh data. A map that is gone leads to the subject of its topic. */
function refresh(
  learning: Learning | null,
  before: SavedData,
  { subjects, topics }: SavedData,
): Learning | null {
  if (learning === null) return startLearning(subjects[0]);
  const { map, topicId } = learning;
  const topic = topics.find(({ id }) => id === topicId);
  const subject =
    topicId === null
      ? subjects.find(({ id }) => id === learning.subject.id)
      : topic && mapSubjectOf(topic);
  if (subject === undefined) {
    const ownerId = topicId === null ? undefined : ownerIn(before, topicId)?.id;
    return startLearning(subjects.find(({ id }) => id === ownerId) ?? subjects[0]);
  }
  const outline = outlineOf(subject);
  const isIntact = [map.selectedId, map.focusId].every((id) => id === null || itemOf(outline, id));
  return isIntact ? { ...learning, subject } : startLearning(subject, topicId);
}

function withTopics(state: ReadyState, topics: readonly ListedTopic[]): ReadyState {
  const { session, learning } = state;
  const before = session.saved;
  const next = withOpenTopic(withSaved(state, { ...before, topics }), topicsOf(state));
  const madeAt = (all: readonly ListedTopic[]) =>
    all.find(({ id }) => id === learning?.topicId)?.map?.set.appliedAt;
  // A change of another topic must not draw this map again.
  if (learning === null || learning.topicId === null || madeAt(before.topics) === madeAt(topics)) {
    return next;
  }
  const refreshed = withLearning(next, refresh(learning, before, next.session.saved));
  const { screen } = refreshed;
  if (screen.name !== 'exercise' || refreshed.learning === null) return refreshed;
  // The exercise on the screen belongs to the map that is gone.
  const { subject } = refreshed.learning;
  const exercise = startExercises(subject, attemptsOf(refreshed, subject));
  return { ...refreshed, screen: { name: 'exercise', exercise } };
}

/** After the open topic was deleted, the one that took its place in the list is open. */
function withOpenTopic(state: ReadyState, before: readonly ListedTopic[]): ReadyState {
  const { screen } = state;
  const topics = topicsOf(state);
  if (screen.name !== 'topics' || topics.some(({ id }) => id === screen.openId)) return state;
  const place = before.findIndex(({ id }) => id === screen.openId);
  const next = topics[Math.max(place, 0)] ?? topics.at(-1);
  const isAdding = screen.panel?.type === 'form' && screen.panel.topicId === null;
  const panel = isAdding ? screen.panel : null;
  return { ...state, screen: { ...screen, openId: next?.id ?? null, panel } };
}

function withApplyStep(state: ReadyState, applying: ApplyStep): ReadyState {
  const { screen } = state;
  return screen.name === 'intake' ? { ...state, screen: { ...screen, applying } } : state;
}

function withSaved(state: ReadyState, saved: SavedData): ReadyState {
  return { ...state, session: { ...state.session, saved } };
}
