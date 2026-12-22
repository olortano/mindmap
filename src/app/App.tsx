import { type ReactNode, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { reviewCardsOf } from '../domain/cards/cards';
import { parseAnswer } from '../domain/exercises/answer';
import { recordAnswer } from '../domain/exercises/attempt';
import { drawTask } from '../domain/exercises/task';
import { dueAt, type Rating } from '../domain/fsrs/fsrs-state';
import { createEntry, type OrganizerChange } from '../domain/organizer/entry';
import { parseQuickAdd } from '../domain/organizer/quick-add';
import { type ProgressByCard, progressOf, recordReview } from '../domain/progress/card-progress';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { saveGradedAnswer } from '../storage/attempts';
import type { LocalDatabase } from '../storage/database';
import { saveOrganizerChange } from '../storage/organizer';
import { saveProgress } from '../storage/progress';
import { saveSingleKeys } from '../storage/settings';
import { importSnapshot } from '../storage/snapshot';
import { Alert } from './Alert';
import { announcementOf, reviewedText } from './announcement';
import {
  type AppState,
  actionFor,
  dueCards,
  isAvailable,
  isWriting,
  type Learning,
  type Notice,
  openCard,
  parentOf,
  type ReadyState,
  type Screen,
  sectionOf,
  updateApp,
} from './app-state';
import { DataScreen } from './DataScreen';
import { checkImport, exportData, type ImportState } from './data-transfer';
import { ExerciseScreen } from './ExerciseScreen';
import { type ExerciseAction, isClosed } from './exercise-state';
import { GlossaryScreen } from './GlossaryScreen';
import { IntakeScreen } from './IntakeScreen';
import { SingleKeys } from './KeyHint';
import { MapScreen } from './MapScreen';
import { NavRail } from './NavRail';
import { OrganizerScreen } from './OrganizerScreen';
import { type PracticeTab, PracticeTabs } from './PracticeTabs';
import { ReviewCard, ReviewDone } from './ReviewScreen';
import { StudyScreen } from './StudyScreen';
import { SubjectsScreen } from './SubjectsScreen';
import { openSession, type Preference, readSavedData, saveLocale, saveTheme } from './session';
import { type Shortcut, useShortcuts } from './shortcuts';
import { TopBar } from './TopBar';
import { TutorScreen } from './TutorScreen';
import { useSystemTheme } from './theme';
import { useIntake } from './use-intake';
import { useTutor } from './use-tutor';
import { formatWhen, localDate, momentOf } from './when';

const WARNINGS = {
  'setting-not-saved': 'notice.settingNotSaved',
  'change-not-saved': 'notice.changeNotSaved',
} satisfies Record<Exclude<Notice['type'], 'reviewed'>, MessageKey>;

const SYSTEM_LOCALE: Locale = navigator.language.startsWith('pl') ? 'pl' : 'en';

export function App() {
  const [state, dispatch] = useReducer(updateApp, { status: 'opening' });
  const now = useNow();
  const systemTheme = useSystemTheme();

  const saved = state.status === 'ready' ? state.session.saved : null;
  const locale = saved?.locale ?? SYSTEM_LOCALE;
  const theme = saved?.theme ?? systemTheme;
  const singleKeys = saved?.singleKeys ?? true;
  const screenName = state.status === 'ready' ? state.screen.name : state.status;

  useEffect(() => {
    if (state.status !== 'opening') return;
    let active = true;
    openSession().then(
      (session) => {
        if (active) dispatch({ type: 'opened', session });
      },
      (error: unknown) => {
        console.error('Opening the local database failed', error);
        if (active) dispatch({ type: 'open-failed' });
      },
    );
    return () => {
      active = false;
    };
  }, [state.status]);

  useLayoutEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.theme = theme;
  }, [locale, theme]);

  const title = useRef<HTMLHeadingElement>(null);
  const main = useRef<HTMLElement>(null);
  const previousScreen = useRef(screenName);
  useLayoutEffect(() => {
    const previous = previousScreen.current;
    previousScreen.current = screenName;
    // At launch the user has not gone anywhere yet, so there is no focus to move.
    if (previous === screenName || (previous === 'opening' && screenName !== 'error')) return;
    main.current?.scrollTo(0, 0);
    // The tabs stay in place while they change the screen below them, so the focus stays too.
    if (document.activeElement?.closest('[data-tab]') != null) return;
    title.current?.focus({ preventScroll: true });
  }, [screenName]);

  useShortcuts(singleKeys, (shortcut) => state.status === 'ready' && runShortcut(state, shortcut));
  const tutor = useTutor(state, locale, dispatch);
  const intake = useIntake(state, dispatch);

  function runShortcut(ready: ReadyState, shortcut: Shortcut): boolean {
    if (shortcut.type === 'rate') return rate(shortcut.rating);
    const action = actionFor(ready, shortcut, Date.now());
    if (action === null) return false;
    dispatch(action);
    return updateApp(ready, action) !== ready;
  }

  function choose(preference: Preference) {
    if (state.status !== 'ready') return;
    const { database } = state.session;
    dispatch({ type: 'choose', preference });
    Promise.all([
      preference.locale && saveLocale(database, preference.locale),
      preference.theme && saveTheme(database, preference.theme),
      preference.singleKeys != null && saveSingleKeys(database, preference.singleKeys),
    ]).catch((error: unknown) => {
      console.error('Saving a setting failed', error);
      dispatch({ type: 'setting-not-saved' });
    });
  }

  function rate(rating: Rating): boolean {
    if (state.status !== 'ready' || isWriting(state)) return false;
    const card = openCard(state);
    if (card === null) return false;
    const { screen, session } = state;
    const { database, saved } = session;
    const previous = progressOf(saved.progress, card.subjectId).get(card.cardId) ?? null;
    const progress = recordReview(card, previous, rating, Date.now());
    dispatch({ type: 'rating', step: 'saving' });
    const planned = screen.name === 'study' ? screen.planned : null;
    saveProgress(database, progress).then(
      async () => {
        if (planned !== null) await saveChange(database, { type: 'check', check: planned.check });
        dispatch({ type: 'reviewed', progress });
      },
      (error: unknown) => {
        console.error('Saving a review failed', error);
        dispatch({ type: 'rating', step: 'failed' });
      },
    );
    return true;
  }

  async function saveChange(database: LocalDatabase, change: OrganizerChange): Promise<void> {
    try {
      await saveOrganizerChange(database, change);
    } catch (error) {
      console.error('Saving a change in the organizer failed', error);
      dispatch({ type: 'organizer-not-changed', change });
      return;
    }
    dispatch({ type: 'organizer-changed', change });
  }

  function changeOrganizer(change: OrganizerChange) {
    if (state.status === 'ready') void saveChange(state.session.database, change);
  }

  function addEntry() {
    if (state.status !== 'ready' || state.screen.name !== 'organizer' || isWriting(state)) return;
    const { text } = state.screen.organizer;
    // The same clock as the preview, so what is saved is what the student saw.
    const reading = parseQuickAdd(text, state.session.saved.subjects, momentOf(now));
    if (!reading.ok) {
      dispatch({ type: 'organizer', action: { type: 'reject' } });
      return;
    }
    const entry = createEntry(reading.draft, crypto.randomUUID(), Date.now());
    dispatch({ type: 'organizer', action: { type: 'add', entryId: entry.id } });
    changeOrganizer({ type: 'save-entry', entry });
  }

  function answer(text: string) {
    if (state.status !== 'ready' || isWriting(state)) return;
    const { session, screen, learning } = state;
    if (screen.name !== 'exercise' || screen.exercise === null || learning === null) return;
    const { exercise, variant, hintsShown, attempt } = screen.exercise;
    const task = drawTask(exercise, variant);
    if (task === null || isClosed(screen.exercise)) return;
    const onExercise = (action: ExerciseAction) => dispatch({ type: 'exercise', action });
    const typed = parseAnswer(text, { commaGroupsThousands: locale === 'en' });
    if (typed === null) {
      onExercise({ type: 'input', input: 'invalid' });
      return;
    }
    const subjectId = learning.subject.id;
    const graded = recordAnswer(
      { subjectId, task, answer: typed, hintsUsed: hintsShown, isRetry: attempt !== null },
      progressOf(session.saved.progress, subjectId),
      Date.now(),
    );
    onExercise({ type: 'input', input: 'saving' });
    saveGradedAnswer(session.database, graded).then(
      () => dispatch({ type: 'answered', graded }),
      (error: unknown) => {
        console.error('Saving an answer failed', error);
        onExercise({ type: 'input', input: 'failed' });
      },
    );
  }

  return (
    <SingleKeys value={singleKeys}>
      <NavRail
        locale={locale}
        current={state.status === 'ready' ? sectionOf(state.screen) : null}
        isAvailable={(section) => state.status === 'ready' && isAvailable(state, section)}
        onGo={(section) => dispatch({ type: 'go', section, now: Date.now() })}
      />
      <div className="workspace">
        <TopBar
          locale={locale}
          title={titleOf(state, locale)}
          titleRef={title}
          controls={
            state.status === 'ready'
              ? {
                  theme,
                  onBack: parentOf(state.screen) && (() => dispatch({ type: 'back' })),
                  onChoose: choose,
                }
              : null
          }
        />
        {state.status === 'ready' && state.notice !== null && state.notice.type !== 'reviewed' && (
          <Alert>{translate(locale, WARNINGS[state.notice.type])}</Alert>
        )}
        <main ref={main} data-screen={screenName}>
          {screenName === 'map' ? renderScreen() : <div className="page">{renderScreen()}</div>}
        </main>
      </div>
      {/* Stays in place while the screens change, because a new region is not read out. */}
      <p role="status" aria-live="polite" className="visually-hidden">
        {state.status === 'ready' && announcementOf(state, locale, now)}
      </p>
    </SingleKeys>
  );

  function renderScreen(): ReactNode {
    if (state.status === 'opening') {
      return <p className="lead">{translate(locale, 'opening.text')}</p>;
    }
    if (state.status === 'error') {
      return (
        <>
          <Alert>{translate(locale, 'error.text')}</Alert>
          <button type="button" className="primary" onClick={() => dispatch({ type: 'open' })}>
            {translate(locale, 'error.retry')}
          </button>
        </>
      );
    }
    const { session, screen, learning, notice } = state;
    switch (screen.name) {
      case 'subjects':
        return (
          <SubjectsScreen
            locale={locale}
            saved={session.saved}
            onOpen={(subject) => dispatch({ type: 'open-subject', subject })}
          />
        );
      case 'data':
        return (
          <DataScreen
            locale={locale}
            exporting={screen.exporting}
            importing={screen.importing}
            singleKeys={singleKeys}
            onChoose={choose}
            onExport={() => exportFile(session.database, screen)}
            onChooseFile={(file) => checkFile(session.database, file)}
            onConfirm={() => importFile(session.database, screen)}
            onCancel={() => {
              if (screen.importing.status === 'ready') {
                dispatch({ type: 'import', state: { status: 'idle' } });
              }
            }}
          />
        );
      case 'intake':
        return (
          <IntakeScreen
            locale={locale}
            intake={intake}
            onOpenProvider={() => {
              dispatch({ type: 'go', section: 'tutor', now: Date.now() });
              dispatch({ type: 'tutor', action: { type: 'show', view: 'provider' } });
            }}
            onGo={(section) => dispatch({ type: 'go', section, now: Date.now() })}
          />
        );
      case 'organizer':
        return (
          <OrganizerScreen
            locale={locale}
            saved={session.saved}
            state={screen.organizer}
            now={now}
            reviewed={notice?.type === 'reviewed' ? reviewedText(notice, locale, now) : null}
            onAction={(action) => dispatch({ type: 'organizer', action })}
            onAdd={addEntry}
            onChange={changeOrganizer}
            onOpenTask={({ id, topic, assessment: { subject } }) => {
              if (topic === null || subject === null) return;
              const check = { day: localDate(now), taskId: id };
              dispatch({ type: 'open-task', subject, topic, check });
            }}
          />
        );
      default:
        return learning && renderLearning(state, learning, screen);
    }
  }

  function renderLearning(
    ready: ReadyState,
    learning: Learning,
    screen: Exclude<Screen, { name: 'subjects' | 'organizer' | 'intake' | 'data' }>,
  ): ReactNode {
    const { subject } = learning;
    const progress = progressOf(ready.session.saved.progress, subject.id);
    const { notice } = ready;
    const message = notice?.type === 'reviewed' ? reviewedText(notice, locale, now) : null;
    const openProgress = progress.get(openCard(ready)?.cardId ?? '') ?? null;
    const go = (section: 'map' | 'review') => () =>
      dispatch({ type: 'go', section, now: Date.now() });
    const openTab = (tab: PracticeTab) =>
      tab === 'review' ? go('review')() : dispatch({ type: 'open-exercises' });
    switch (screen.name) {
      case 'map':
        return (
          <MapScreen
            locale={locale}
            learning={learning}
            progress={progress}
            now={now}
            message={message}
            onMap={(action) => dispatch({ type: 'map', action })}
            onRate={rate}
            onReadTopic={(topic) => dispatch({ type: 'read-topic', topic })}
            onShowTerm={(termId) => dispatch({ type: 'show-term', termId })}
          />
        );
      case 'study':
        return (
          <StudyScreen
            locale={locale}
            subject={subject}
            topic={screen.topic}
            step={screen.step}
            progress={openProgress}
            now={now}
            onReveal={() => dispatch({ type: 'reveal' })}
            onRate={rate}
          />
        );
      case 'tutor':
        return (
          <TutorScreen
            locale={locale}
            subject={subject}
            tutor={ready.session.saved.tutor}
            screen={screen.tutor}
            controls={tutor}
            onAction={(action) => dispatch({ type: 'tutor', action })}
          />
        );
      case 'glossary':
        return (
          <GlossaryScreen
            locale={locale}
            subject={subject}
            progress={progress}
            termId={screen.termId}
          />
        );
      case 'exercise':
      case 'review': {
        const queue = screen.name === 'review' ? screen.queue : dueCards(ready, now);
        return (
          <>
            <PracticeTabs
              locale={locale}
              current={screen.name}
              counts={{ review: queue.length, exercise: subject.exercises.length }}
              onOpen={openTab}
            />
            {screen.name === 'review' ? renderReview(screen) : renderExercise(screen)}
          </>
        );
      }
    }

    function renderExercise({ exercise }: Extract<Screen, { name: 'exercise' }>): ReactNode {
      if (exercise === null) return <p className="lead">{translate(locale, 'exercise.none')}</p>;
      return (
        <ExerciseScreen
          locale={locale}
          subject={subject}
          state={exercise}
          progress={progress}
          now={now}
          onAction={(action) => dispatch({ type: 'exercise', action })}
          onAnswer={answer}
        />
      );
    }

    function renderReview(review: Extract<Screen, { name: 'review' }>): ReactNode {
      const [card] = review.queue;
      if (card === undefined) {
        return (
          <ReviewDone
            locale={locale}
            done={review.done}
            hasMore={dueCards(ready, now).length > 0}
            nextDue={nextDue(learning, progress, locale, now)}
            onMore={go('review')}
            onMap={go('map')}
          />
        );
      }
      return (
        <ReviewCard
          locale={locale}
          card={card}
          position={review.done + 1}
          total={review.done + review.queue.length}
          step={review.step}
          progress={progress.get(card.id) ?? null}
          now={now}
          message={message}
          onReveal={() => dispatch({ type: 'reveal' })}
          onRate={rate}
        />
      );
    }
  }

  function exportFile(database: LocalDatabase, screen: Extract<Screen, { name: 'data' }>) {
    if (screen.exporting === 'saving') return;
    dispatch({ type: 'export', state: 'saving' });
    exportData(database, Date.now()).then(
      (result) => dispatch({ type: 'export', state: result }),
      (error: unknown) => {
        console.error('Exporting the data failed', error);
        dispatch({ type: 'export', state: 'failed' });
      },
    );
  }

  function checkFile(database: LocalDatabase, file: File) {
    checkImport(database, file, Date.now()).then(
      (result) => dispatch({ type: 'import', state: result }),
      (error: unknown) => {
        console.error('Checking the import file failed', error);
        dispatch({ type: 'import', state: { status: 'failed', during: 'check' } });
      },
    );
  }

  async function importFile(database: LocalDatabase, screen: Extract<Screen, { name: 'data' }>) {
    const { importing } = screen;
    if (importing.status !== 'ready') return;
    dispatch({ type: 'import', state: { ...importing, status: 'importing' } });
    const result = await importSnapshot(database, importing.snapshot).then(
      (): ImportState => ({ status: 'done' }),
      (error: unknown): ImportState => {
        console.error('Importing the data failed', error);
        return { status: 'failed', during: 'import' };
      },
    );
    // An interrupted import has written some records too. The next review must build on them.
    try {
      dispatch({ type: 'reload', saved: await readSavedData(database) });
      dispatch({ type: 'import', state: result });
    } catch (error) {
      console.error('Reading the imported data failed', error);
      dispatch({ type: 'import', state: { status: 'failed', during: 'import' } });
    }
  }
}

function nextDue(
  { subject }: Learning,
  progress: ProgressByCard,
  locale: Locale,
  now: number,
): string | null {
  const dates = reviewCardsOf(subject, progress).flatMap(({ id }) => {
    const reviewed = progress.get(id);
    return reviewed === undefined ? [] : [dueAt(reviewed.fsrs)];
  });
  return dates.length === 0 ? null : formatWhen(locale, Math.min(...dates), now);
}

function titleOf(state: AppState, locale: Locale): string {
  if (state.status === 'opening') return 'MindMap';
  if (state.status === 'error') return translate(locale, 'error.title');
  const { screen, learning } = state;
  const subject = learning?.subject.title[locale] ?? '';
  switch (screen.name) {
    case 'subjects':
      return translate(locale, 'subjects.title');
    case 'map':
      return subject;
    case 'study':
      return screen.topic.title[locale];
    case 'review':
    case 'exercise':
      return translate(locale, 'review.title', { subject });
    case 'glossary':
      return translate(locale, 'glossary.title', { subject });
    case 'tutor':
      return translate(locale, 'tutor.title', { subject });
    case 'organizer':
      return translate(locale, 'organizer.title');
    case 'intake':
      return translate(locale, 'intake.title');
    case 'data':
      return translate(locale, 'data.title');
  }
}

/** Ticks once a minute, so review dates stay right while the app is left open. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
