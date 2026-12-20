import { type Card, cardIdOfNode, cardsOf, reviewQueue, topicCardId } from '../domain/cards/cards';
import { outlineOf } from '../domain/knowledge/outline';
import type { LocalizedText, Subject, Topic } from '../domain/knowledge/subject';
import { type CardProgress, progressOf } from '../domain/progress/card-progress';
import type { ExportState, ImportState } from './data-transfer';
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
import type { Section } from './sections';
import type { Preference, SavedData, Session } from './session';
import type { Shortcut } from './shortcuts';

/** `recall` hides the explanation; in every later step it is open. */
export type StudyStep = 'recall' | 'open' | 'saving' | 'failed';
export type ReviewStep = 'front' | 'back' | 'saving' | 'failed';

export type Screen =
  | { readonly name: 'subjects' }
  | { readonly name: 'map' }
  | { readonly name: 'study'; readonly topic: Topic; readonly step: StudyStep }
  | {
      readonly name: 'review';
      readonly queue: readonly Card[];
      readonly done: number;
      readonly step: ReviewStep;
    }
  | { readonly name: 'glossary'; readonly termId: string | null }
  | { readonly name: 'data'; readonly exporting: ExportState; readonly importing: ImportState };

export type Notice =
  | { readonly type: 'reviewed'; readonly name: LocalizedText; readonly progress: CardProgress }
  | { readonly type: 'setting-not-saved' };

export interface Learning {
  readonly subject: Subject;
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
  | { readonly type: 'open-subject'; readonly subject: Subject }
  | { readonly type: 'read-topic'; readonly topic: Topic }
  | { readonly type: 'show-term'; readonly termId: string }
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
  | { readonly type: 'export'; readonly state: ExportState }
  | { readonly type: 'import'; readonly state: ImportState }
  | { readonly type: 'reload'; readonly saved: SavedData };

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
        }),
        learning: refresh(learning, action.saved.subjects),
      };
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
  switch (action.type) {
    case 'open-subject':
      return {
        ...show({ name: 'map' }),
        learning:
          learning?.subject.id === action.subject.id ? learning : startLearning(action.subject),
      };
    case 'read-topic': {
      if (learning === null) return state;
      const progress = progressOf(session.saved.progress, learning.subject.id);
      const isKnown = progress.has(topicCardId(action.topic.id));
      return show({ name: 'study', topic: action.topic, step: isKnown ? 'recall' : 'open' });
    }
    case 'show-term':
      return show({ name: 'glossary', termId: action.termId });
    case 'back':
      return parentOf(screen) === null ? state : show({ name: 'map' });
    case 'go': {
      const { section, now } = action;
      if (!isAvailable(state, section)) return state;
      const isFinished = screen.name === 'review' && screen.queue.length === 0;
      if (screen.name === section && !isFinished) return state;
      switch (section) {
        case 'subjects':
        case 'map':
          return show({ name: section });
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

export function isAvailable(state: ReadyState, section: Section): boolean {
  return section === 'subjects' || section === 'data' || state.learning !== null;
}

export function sectionOf(screen: Screen): Section {
  return screen.name === 'study' ? 'map' : screen.name;
}

export function parentOf(screen: Screen): Section | null {
  return screen.name === 'study' ? 'map' : null;
}

export function dueCards({ learning, session }: ReadyState, now: number): readonly Card[] {
  if (learning === null) return [];
  const { subject } = learning;
  return reviewQueue(cardsOf(subject), progressOf(session.saved.progress, subject.id), now);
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
    (screen.name === 'data' && screen.importing.status === 'importing') ||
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
    case 'step':
      return onMap({ type: 'step', step: shortcut.step });
    case 'back':
      if (screen.name === 'data') {
        return screen.importing.status === 'ready'
          ? { type: 'import', state: { status: 'idle' } }
          : null;
      }
      return onMap({ type: 'leave' }) ?? { type: 'back' };
  }
}

function cardName(card: Card): LocalizedText {
  switch (card.kind) {
    case 'topic':
      return card.topic.title;
    case 'node':
      return card.node.label;
    case 'term':
      return card.term.term;
  }
}

function afterReview(state: ReadyState, progress: CardProgress): ReadyState {
  const card = openCard(state);
  const { session, screen } = state;
  if (card === null) return state;
  const others = session.saved.progress.filter(
    ({ subjectId, cardId }) => subjectId !== progress.subjectId || cardId !== progress.cardId,
  );
  const reviewed: ReadyState = {
    ...withSaved(state, { ...session.saved, progress: [...others, progress] }),
    notice: { type: 'reviewed', name: card.name, progress },
  };
  switch (screen.name) {
    case 'study':
      return { ...reviewed, screen: { name: 'map' } };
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

type ChangeMap = (map: MapState, subject: Subject) => MapState;

function updateMapOf(state: ReadyState, change: ChangeMap): ReadyState {
  const next = withMap(state, change);
  if (next === state || state.notice?.type !== 'reviewed') return next;
  return { ...next, notice: null };
}

function withMap(state: ReadyState, change: ChangeMap): ReadyState {
  if (state.learning === null) return state;
  const { subject, map } = state.learning;
  const next = change(map, subject);
  return next === map ? state : { ...state, learning: { subject, map: next } };
}

function startLearning(subject: Subject | undefined): Learning | null {
  return subject === undefined ? null : { subject, map: startMap(outlineOf(subject)) };
}

function refresh(learning: Learning | null, subjects: readonly Subject[]): Learning | null {
  const subject = subjects.find(({ id }) => id === learning?.subject.id);
  if (learning === null || subject === undefined) return startLearning(subjects[0]);
  const outline = outlineOf(subject);
  const { selectedId, focusId } = learning.map;
  const isIntact = [selectedId, focusId].every((id) => id === null || itemOf(outline, id));
  return isIntact ? { subject, map: learning.map } : startLearning(subject);
}

function withSaved(state: ReadyState, saved: SavedData): ReadyState {
  return { ...state, session: { ...state.session, saved } };
}
