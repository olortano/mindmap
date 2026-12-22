import {
  type Card,
  cardIdOfNode,
  reviewCardsOf,
  reviewQueue,
  topicCardId,
} from '../domain/cards/cards';
import type { ExerciseAttempt, GradedAnswer } from '../domain/exercises/attempt';
import type { IntakeDraft } from '../domain/kb-intake/intake-draft';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { outlineOf } from '../domain/knowledge/outline';
import type { LocalizedText, Subject, Topic } from '../domain/knowledge/subject';
import { applyChange, type OrganizerChange, type StudyCheck } from '../domain/organizer/entry';
import { type CardProgress, progressOf } from '../domain/progress/card-progress';
import type { ProviderSettings } from '../domain/tutor/provider';
import type { TutorChange } from '../domain/tutor/thread';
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
import {
  type OrganizerAction,
  type OrganizerState,
  startOrganizer,
  updateOrganizer,
  withChange,
  withFailedChange,
} from './organizer-state';
import type { Section } from './sections';
import type { Preference, SavedData, Session } from './session';
import type { Shortcut } from './shortcuts';
import {
  startTutor,
  type TutorAction,
  type TutorScreen,
  updateTutor,
  withTutorChanges,
} from './tutor-state';

/** `recall` hides the explanation; in every later step it is open. */
export type StudyStep = 'recall' | 'open' | 'saving' | 'failed';
/** `done` stays until the next change of the draft. */
export type ApplyStep = 'idle' | 'saving' | 'failed' | 'done';
export type ReviewStep = 'front' | 'back' | 'saving' | 'failed';

export interface PlannedStudy {
  readonly check: StudyCheck;
  readonly organizer: OrganizerState;
}

export type Screen =
  | { readonly name: 'subjects' }
  | { readonly name: 'map' }
  | {
      readonly name: 'study';
      readonly topic: Topic;
      readonly step: StudyStep;
      /** Null when the topic was opened from the map. */
      readonly planned: PlannedStudy | null;
    }
  | {
      readonly name: 'review';
      readonly queue: readonly Card[];
      readonly done: number;
      readonly step: ReviewStep;
    }
  /** Null when the subject has no exercises. */
  | { readonly name: 'exercise'; readonly exercise: ExerciseState | null }
  | { readonly name: 'organizer'; readonly organizer: OrganizerState }
  | { readonly name: 'intake'; readonly applying: ApplyStep }
  | { readonly name: 'glossary'; readonly termId: string | null }
  | { readonly name: 'tutor'; readonly tutor: TutorScreen }
  | { readonly name: 'data'; readonly exporting: ExportState; readonly importing: ImportState };

export type Notice =
  | { readonly type: 'reviewed'; readonly name: LocalizedText; readonly progress: CardProgress }
  | { readonly type: 'setting-not-saved' }
  /** A change in the Organizer failed after the user had left it. */
  | { readonly type: 'change-not-saved' };

export interface Learning {
  readonly subject: StudySubject;
  readonly map: MapState;
}

export interface ReadyState {
  readonly status: 'ready';
  readonly session: Session;
  readonly learning: Learning | null;
  readonly screen: Screen;
  readonly notice: Notice | null;
}

export type AppState = { readonly status: 'opening' } | { readonly status: 'error' } | ReadyState;

type NavigationAction =
  | { readonly type: 'go'; readonly section: Section; readonly now: number }
  | { readonly type: 'open-subject'; readonly subject: StudySubject }
  | { readonly type: 'read-topic'; readonly topic: Topic }
  | {
      readonly type: 'open-task';
      readonly subject: Subject;
      readonly topic: Topic;
      readonly check: StudyCheck;
    }
  | { readonly type: 'show-term'; readonly termId: string }
  | { readonly type: 'open-exercises' }
  | { readonly type: 'back' };

export type AppAction =
  | { readonly type: 'open' }
  | { readonly type: 'opened'; readonly session: Session }
  | { readonly type: 'open-failed' }
  | { readonly type: 'choose'; readonly preference: Preference }
  | { readonly type: 'setting-not-saved' }
  | NavigationAction
  | { readonly type: 'map'; readonly action: MapAction }
  | { readonly type: 'reveal' }
  | { readonly type: 'rating'; readonly step: 'saving' | 'failed' }
  | { readonly type: 'reviewed'; readonly progress: CardProgress }
  | { readonly type: 'exercise'; readonly action: ExerciseAction }
  | { readonly type: 'answered'; readonly graded: GradedAnswer }
  | { readonly type: 'organizer'; readonly action: OrganizerAction }
  | { readonly type: 'organizer-changed'; readonly change: OrganizerChange }
  | { readonly type: 'organizer-not-changed'; readonly change: OrganizerChange }
  | { readonly type: 'export'; readonly state: ExportState }
  | { readonly type: 'import'; readonly state: ImportState }
  | { readonly type: 'reload'; readonly saved: SavedData }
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

/** What the Tutor's requests report back, also after the student has left the screen. */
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
        screen: { name: 'subjects' },
        notice: null,
      };
  }
  if (state.status !== 'ready') return state;
  const { session, screen, learning } = state;

  switch (action.type) {
    case 'choose':
      return withSaved(state, { ...session.saved, ...action.preference });
    case 'setting-not-saved':
      return { ...state, notice: { type: 'setting-not-saved' } };
    case 'reload':
      return {
        ...withSaved(state, {
          ...action.saved,
          locale: session.saved.locale ?? action.saved.locale,
          theme: session.saved.theme ?? action.saved.theme,
          singleKeys: session.saved.singleKeys ?? action.saved.singleKeys,
          // An import has no draft in it, and the last edit may still be on its way to the database.
          intakeDraft: session.saved.intakeDraft,
        }),
        learning: refresh(learning, action.saved.subjects),
      };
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
        isOpen ? reloaded : { ...reloaded, learning: startLearning(applied) },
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
      return screen.name === 'organizer' ? next : { ...next, notice: { type: 'change-not-saved' } };
    }
    case 'tutor':
      if (screen.name !== 'tutor') return state;
      return { ...state, screen: { ...screen, tutor: updateTutor(screen.tutor, action.action) } };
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
  const show = (next: Screen): ReadyState => ({ ...state, screen: next, notice: null });
  const learn = (subject: StudySubject): Learning | null =>
    learning?.subject.id === subject.id ? learning : startLearning(subject);
  const study = (subject: Subject, topic: Topic, planned: PlannedStudy | null): Screen => {
    const isKnown = progressOf(session.saved.progress, subject.id).has(topicCardId(topic.id));
    return { name: 'study', topic, step: isKnown ? 'recall' : 'open', planned };
  };
  switch (action.type) {
    case 'open-subject':
      return {
        ...show({ name: 'map' }),
        learning: learn(action.subject),
      };
    case 'read-topic':
      return learning === null ? state : show(study(learning.subject, action.topic, null));
    case 'open-task': {
      const { topic, check } = action;
      const subject = session.saved.subjects.find(({ id }) => id === action.subject.id);
      if (screen.name !== 'organizer' || subject === undefined) return state;
      const organizer = { ...screen.organizer, message: null };
      return { ...show(study(subject, topic, { check, organizer })), learning: learn(subject) };
    }
    case 'show-term':
      return show({ name: 'glossary', termId: action.termId });
    case 'open-exercises':
      if (learning === null || screen.name === 'exercise') return state;
      return show({
        name: 'exercise',
        exercise: startExercises(learning.subject, attemptsOf(state, learning.subject)),
      });
    case 'back':
      return screen.name === 'study' ? show(behind(screen)) : state;
    case 'go': {
      const { section, now } = action;
      if (!isAvailable(state, section)) return state;
      const isFinished = screen.name === 'review' && screen.queue.length === 0;
      if (screen.name === section && !isFinished) return state;
      switch (section) {
        case 'subjects':
        case 'map':
          return show({ name: section });
        case 'intake':
          return show({ name: section, applying: 'idle' });
        case 'organizer': {
          const planned = screen.name === 'study' ? screen.planned : null;
          return show({ name: section, organizer: planned?.organizer ?? startOrganizer() });
        }
        case 'glossary':
          return show({ name: 'glossary', termId: null });
        case 'tutor':
          return show({ name: 'tutor', tutor: startTutor(session.saved.tutor.provider) });
        case 'data':
          return show({ name: 'data', exporting: 'idle', importing: { status: 'idle' } });
        case 'review':
          return show({ name: 'review', queue: dueCards(state, now), done: 0, step: 'front' });
      }
    }
  }
}

export function isAvailable(state: ReadyState, section: Section): boolean {
  const needsSubject =
    section === 'map' || section === 'review' || section === 'glossary' || section === 'tutor';
  return !needsSubject || state.learning !== null;
}

export function sectionOf(screen: Screen): Section {
  if (screen.name === 'study') return behind(screen).name;
  return screen.name === 'exercise' ? 'review' : screen.name;
}

export function parentOf(screen: Screen): Section | null {
  return screen.name === 'study' ? behind(screen).name : null;
}

function behind({
  planned,
}: Extract<Screen, { name: 'study' }>): Extract<Screen, { name: 'map' | 'organizer' }> {
  return planned === null ? { name: 'map' } : { name: 'organizer', organizer: planned.organizer };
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

export function isWriting({ screen, learning }: ReadyState): boolean {
  return (
    ((screen.name === 'study' || screen.name === 'review') && screen.step === 'saving') ||
    (screen.name === 'exercise' && screen.exercise?.input === 'saving') ||
    (screen.name === 'organizer' && screen.organizer.input.name === 'saving') ||
    (screen.name === 'intake' && screen.applying === 'saving') ||
    (screen.name === 'data' && screen.importing.status === 'importing') ||
    (screen.name === 'tutor' && screen.tutor.exchange.step === 'saving') ||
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
    case 'go':
      return { type: 'go', section: shortcut.section, now };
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
      if (screen.name === 'data') {
        return screen.importing.status === 'ready'
          ? { type: 'import', state: { status: 'idle' } }
          : null;
      }
      if (screen.name === 'tutor') return tutorBack(screen.tutor);
      return onMap({ type: 'leave' }) ?? { type: 'back' };
  }
}

/** Escape closes the open definition first, then the provider view. */
function tutorBack({ term, view }: TutorScreen): AppAction | null {
  if (term !== null) return { type: 'tutor', action: { type: 'close-term' } };
  return view === 'provider' ? { type: 'tutor', action: { type: 'show', view: 'chat' } } : null;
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
      return { ...reviewed, screen: behind(screen) };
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
  const { screen } = state;
  if (screen.name === 'study' && screen.planned !== null) {
    const planned = { ...screen.planned, organizer: change(screen.planned.organizer) };
    return { ...state, screen: { ...screen, planned } };
  }
  if (screen.name !== 'organizer') return state;
  const organizer = change(screen.organizer);
  if (organizer === screen.organizer) return state;
  return withoutReviewNotice({ ...state, screen: { ...screen, organizer } });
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
  return next === map ? state : { ...state, learning: { subject, map: next } };
}

function startLearning(subject: StudySubject | undefined): Learning | null {
  return subject === undefined ? null : { subject, map: startMap(outlineOf(subject)) };
}

function refresh(learning: Learning | null, subjects: readonly StudySubject[]): Learning | null {
  const subject = subjects.find(({ id }) => id === learning?.subject.id);
  if (learning === null || subject === undefined) return startLearning(subjects[0]);
  const outline = outlineOf(subject);
  const { selectedId, focusId } = learning.map;
  const isIntact = [selectedId, focusId].every((id) => id === null || itemOf(outline, id));
  return isIntact ? { subject, map: learning.map } : startLearning(subject);
}

function withApplyStep(state: ReadyState, applying: ApplyStep): ReadyState {
  const { screen } = state;
  return screen.name === 'intake' ? { ...state, screen: { ...screen, applying } } : state;
}

function withSaved(state: ReadyState, saved: SavedData): ReadyState {
  return { ...state, session: { ...state.session, saved } };
}
