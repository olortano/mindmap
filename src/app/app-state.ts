import type { Subject, Topic } from '../domain/knowledge/subject';
import type { TopicProgress } from '../domain/progress/topic-progress';
import type { ExportState, ImportState } from './data-transfer';
import type { SavedData, Session } from './session';

/** `recall` hides the explanation; in every later step it is open. */
export type StudyStep = 'recall' | 'open' | 'saving' | 'failed';

type LearningScreen =
  | { readonly name: 'subjects' }
  | { readonly name: 'topics'; readonly subject: Subject }
  | {
      readonly name: 'study';
      readonly subject: Subject;
      readonly topic: Topic;
      readonly step: StudyStep;
    };

export type Screen =
  | LearningScreen
  | {
      readonly name: 'data';
      readonly returnTo: LearningScreen;
      readonly exporting: ExportState;
      readonly importing: ImportState;
    };

export type Notice =
  | { readonly type: 'reviewed'; readonly topic: Topic; readonly progress: TopicProgress }
  | { readonly type: 'setting-not-saved' };

export type AppState =
  | { readonly status: 'opening' }
  | { readonly status: 'error' }
  | {
      readonly status: 'ready';
      readonly session: Session;
      readonly screen: Screen;
      readonly notice: Notice | null;
    };

type ReadyState = Extract<AppState, { status: 'ready' }>;

type NavigationAction =
  | { readonly type: 'show-topics'; readonly subject: Subject }
  | { readonly type: 'show-topic'; readonly topic: Topic }
  | { readonly type: 'show-data' }
  | { readonly type: 'back' };

export type AppAction =
  | { readonly type: 'open' }
  | { readonly type: 'opened'; readonly session: Session }
  | { readonly type: 'open-failed' }
  | { readonly type: 'choose'; readonly preference: Partial<Pick<SavedData, 'locale' | 'theme'>> }
  | { readonly type: 'setting-not-saved' }
  | NavigationAction
  | { readonly type: 'study'; readonly step: StudyStep }
  | { readonly type: 'reviewed'; readonly progress: TopicProgress }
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
        screen: { name: 'subjects' },
        notice: null,
      };
  }
  if (state.status !== 'ready') return state;
  const { session, screen } = state;

  switch (action.type) {
    case 'choose':
      return withSaved(state, { ...session.saved, ...action.preference });
    case 'setting-not-saved':
      return { ...state, notice: { type: 'setting-not-saved' } };
    case 'reload':
      // A choice made while the data was being read is newer than what the read returned.
      return withSaved(state, {
        ...action.saved,
        locale: session.saved.locale ?? action.saved.locale,
        theme: session.saved.theme ?? action.saved.theme,
      });
    case 'study':
      return screen.name === 'study'
        ? { ...state, screen: { ...screen, step: action.step } }
        : state;
    case 'reviewed': {
      if (screen.name !== 'study') return state;
      const { progress } = action;
      const others = session.saved.progress.filter((item) => !isSameTopic(item, progress));
      return {
        ...withSaved(state, { ...session.saved, progress: [...others, progress] }),
        screen: { name: 'topics', subject: screen.subject },
        notice: { type: 'reviewed', topic: screen.topic, progress },
      };
    }
    case 'export':
      return screen.name === 'data'
        ? { ...state, screen: { ...screen, exporting: action.state } }
        : state;
    case 'import':
      return screen.name === 'data'
        ? { ...state, screen: { ...screen, importing: action.state } }
        : state;
    default: {
      // Leaving mid-write would hide whether it worked.
      const next = isWriting(screen) ? screen : navigate(session.saved, screen, action);
      return next === screen ? state : { ...state, screen: next, notice: null };
    }
  }
}

function navigate(saved: SavedData, screen: Screen, action: NavigationAction): Screen {
  switch (action.type) {
    case 'show-topics':
      return { name: 'topics', subject: action.subject };
    case 'show-topic': {
      if (screen.name !== 'topics') return screen;
      const { subject } = screen;
      const reviewed = findProgress(saved.progress, subject, action.topic) !== null;
      return { name: 'study', subject, topic: action.topic, step: reviewed ? 'recall' : 'open' };
    }
    case 'show-data':
      return screen.name === 'data'
        ? screen
        : { name: 'data', returnTo: screen, exporting: 'idle', importing: { status: 'idle' } };
    case 'back':
      return parentOf(screen) ?? screen;
  }
}

export function parentOf(screen: Screen): Screen | null {
  switch (screen.name) {
    case 'subjects':
      return null;
    case 'topics':
      return { name: 'subjects' };
    case 'study':
      return { name: 'topics', subject: screen.subject };
    case 'data':
      return screen.returnTo;
  }
}

export function findProgress(
  progress: readonly TopicProgress[],
  subject: Subject,
  topic: Topic,
): TopicProgress | null {
  const wanted = { subjectId: subject.id, topicId: topic.id };
  return progress.find((item) => isSameTopic(item, wanted)) ?? null;
}

type TopicKey = Pick<TopicProgress, 'subjectId' | 'topicId'>;

function isSameTopic(a: TopicKey, b: TopicKey): boolean {
  return a.subjectId === b.subjectId && a.topicId === b.topicId;
}

function isWriting(screen: Screen): boolean {
  return (
    (screen.name === 'study' && screen.step === 'saving') ||
    (screen.name === 'data' && screen.importing.status === 'importing')
  );
}

function withSaved(state: ReadyState, saved: SavedData): ReadyState {
  return { ...state, session: { ...state.session, saved } };
}
