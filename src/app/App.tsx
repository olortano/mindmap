import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { reviewCardsOf } from '../domain/cards/cards';
import { subjectFiles } from '../domain/course/topic';
import { parseAnswer } from '../domain/exercises/answer';
import { recordAnswer } from '../domain/exercises/attempt';
import { drawTask } from '../domain/exercises/task';
import { dueAt, type Rating } from '../domain/fsrs/fsrs-state';
import { createEntry } from '../domain/organizer/entry';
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
import { AssessmentsScreen } from './AssessmentsScreen';
import { AssistantCorner } from './AssistantCorner';
import { announcementOf, reviewedText } from './announcement';
import {
  actionFor,
  type CourseScreen,
  chatSubjects,
  dueCards,
  isCourseScreen,
  isOrganizerScreen,
  isWriting,
  type Learning,
  type Notice,
  openCard,
  ownerOf,
  type ReadyState,
  type Screen,
  screenBehind,
  topicsOf,
  updateApp,
} from './app-state';
import { CalendarScreen } from './CalendarScreen';
import type { ChatProps } from './Chat';
import { ChatPanel } from './ChatPanel';
import { CourseShell } from './CourseShell';
import { receiverOf } from './calendar-text';
import { cornerClearance, DEFAULT_CHAT_SIZE } from './chat-size';
import { DataScreen } from './DataScreen';
import { checkImport, exportData, type ImportState } from './data-transfer';
import { ExerciseScreen } from './ExerciseScreen';
import { type ExerciseAction, isClosed } from './exercise-state';
import { GlossaryScreen } from './GlossaryScreen';
import { IntakeScreen } from './IntakeScreen';
import { SingleKeys } from './KeyHint';
import { MapScreen } from './MapScreen';
import { NewSubjectScreen } from './NewSubjectScreen';
import { OpenTestScreen } from './OpenTestScreen';
import type { EntryChange, OrganizerAction } from './organizer-state';
import { masteryOf, viewOrganizer } from './organizer-view';
import { PanelBar } from './PanelBar';
import { type PracticeTab, PracticeTabs } from './PracticeTabs';
import { ProfessorScreen } from './ProfessorScreen';
import { ReviewCard, ReviewDone } from './ReviewScreen';
import { Brand, Sidebar } from './Sidebar';
import { StudyScreen } from './StudyScreen';
import { type CourseTab, GROUND, type Section } from './sections';
import { openSession, type Preference, readSavedData, saveLocale, saveTheme } from './session';
import { type Shortcut, useShortcuts } from './shortcuts';
import { TopicsScreen } from './TopicsScreen';
import { useTheme } from './theme';
import { currentThread, type ProfessorMood, professorMood } from './tutor-state';
import { useCalendarPanel } from './use-calendar-panel';
import { useDroppedFile } from './use-dropped-file';
import { useAssessmentForm } from './use-entry-form';
import { useIntake } from './use-intake';
import { useOpenTests } from './use-open-tests';
import { useTopics } from './use-topics';
import { useTutor } from './use-tutor';
import { formatFullDay, formatWhen, localDate, momentOf } from './when';

const WARNINGS = {
  'setting-not-saved': 'notice.settingNotSaved',
  'change-not-saved': 'notice.changeNotSaved',
} satisfies Record<Exclude<Notice['type'], 'reviewed'>, MessageKey>;

const SYSTEM_LOCALE: Locale = navigator.language.startsWith('pl') ? 'pl' : 'en';

export function App() {
  const [state, dispatch] = useReducer(updateApp, { status: 'opening' });
  const now = useNow();
  const [chatSize, setChatSize] = useState(DEFAULT_CHAT_SIZE);

  const saved = state.status === 'ready' ? state.session.saved : null;
  const locale = saved?.locale ?? SYSTEM_LOCALE;
  const themeChoice = saved?.theme ?? 'system';
  const theme = useTheme(themeChoice);
  const singleKeys = saved?.singleKeys ?? true;
  const screenName = state.status === 'ready' ? state.screen.name : state.status;
  const isFull = state.status === 'ready' && state.screen.name === 'map' && state.screen.isFull;
  // The sidebar shows its numbers on every screen, and typing must not count them all again.
  const view = useMemo(() => saved && viewOrganizer(saved, now), [saved, now]);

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
  const shownSubjectId =
    state.status === 'ready' && isCourseScreen(state.screen)
      ? (state.learning?.subject.id ?? null)
      : null;
  const previousPlace = useRef({ screenName, shownSubjectId });
  useLayoutEffect(() => {
    const previous = previousPlace.current;
    previousPlace.current = { screenName, shownSubjectId };
    const isSameSubject = previous.shownSubjectId === shownSubjectId;
    // At launch the user has not gone anywhere yet, so there is no focus to move.
    if (previous.screenName === screenName && isSameSubject) return;
    if (previous.screenName === 'opening' && screenName !== 'error') return;
    main.current?.scrollTo(0, 0);
    // The tabs stay in place while they change the screen below them, so the focus stays too.
    if (isSameSubject && document.activeElement?.closest('[data-tab]') != null) return;
    title.current?.focus({ preventScroll: true });
  }, [screenName, shownSubjectId]);

  useShortcuts(singleKeys, (shortcut) => state.status === 'ready' && runShortcut(state, shortcut));
  const tutor = useTutor(state, locale, dispatch);
  const intake = useIntake(state, dispatch);
  const calendar = useCalendarPanel(state, now, dispatch, changeOrganizer);
  const assessmentForm = useAssessmentForm(state, now, dispatch, changeOrganizer);
  const topics = useTopics(state, dispatch);
  const openTests = useOpenTests(state, locale, dispatch);
  useDroppedFile(state.status === 'ready', (file) => {
    const receivers = { topics, calendar, studio: intake };
    receivers[receiverOf(file, screenName)].receiveDrop(file);
  });

  const go = (section: Section) => dispatch({ type: 'go', section, now: Date.now() });

  function runShortcut(ready: ReadyState, shortcut: Shortcut): boolean {
    if (shortcut.type === 'rate') return rate(shortcut.rating);
    // A form that is being saved stays, because it has to come back if that fails.
    if (shortcut.type === 'back' && topics.work.job.name === 'saving') return true;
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
    const { database, saved } = state.session;
    const previous = progressOf(saved.progress, card.subjectId).get(card.cardId) ?? null;
    const progress = recordReview(card, previous, rating, Date.now());
    dispatch({ type: 'rating', step: 'saving' });
    saveProgress(database, progress).then(
      () => dispatch({ type: 'reviewed', progress }),
      (error: unknown) => {
        console.error('Saving a review failed', error);
        dispatch({ type: 'rating', step: 'failed' });
      },
    );
    return true;
  }

  async function changeOrganizer(change: EntryChange): Promise<void> {
    if (state.status !== 'ready') return;
    await saveOrganizerChange(state.session.database, change).then(
      () => dispatch({ type: 'organizer-changed', change }),
      (error: unknown) => {
        console.error('Saving a change in the organizer failed', error);
        dispatch({ type: 'organizer-not-changed', change });
      },
    );
  }

  function addEntry() {
    if (state.status !== 'ready' || !isOrganizerScreen(state.screen) || isWriting(state)) return;
    const { text } = state.organizer;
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
      {state.status === 'ready' && view !== null
        ? !isFull && (
            <Sidebar
              locale={locale}
              state={state}
              view={view}
              onChoose={(place) => dispatch({ type: 'choose-place', place, now: Date.now() })}
            />
          )
        : renderBrand()}
      <div className="workspace">
        {state.status === 'ready' && state.notice !== null && state.notice.type !== 'reviewed' && (
          <Alert>{translate(locale, WARNINGS[state.notice.type])}</Alert>
        )}
        <main ref={main} data-screen={screenName} data-full={isFull}>
          {renderScreen()}
        </main>
      </div>
      {state.status === 'ready' && renderChat(state)}
      {/* Stays in place while the screens change, because a new region is not read out. */}
      <p role="status" aria-live="polite" className="visually-hidden">
        {state.status === 'ready' && announcementOf(state, locale, now)}
      </p>
    </SingleKeys>
  );

  function renderBrand(): ReactNode {
    return (
      <div className="sidebar">
        <Brand />
      </div>
    );
  }

  function openProvider() {
    dispatch({ type: 'open-chat', view: 'provider' });
  }

  function chatOf(ready: ReadyState): ChatProps {
    const { session, learning, chat } = ready;
    return {
      locale,
      subject: learning?.subject ?? null,
      tutor: session.saved.tutor,
      screen: chat.tutor,
      controls: tutor,
      onAction: (action) => dispatch({ type: 'tutor', action }),
      onSubject: (subject) => dispatch({ type: 'choose-chat-subject', subject }),
      onAddMaterial: () => go('intake'),
      onClose: () => dispatch({ type: 'close-chat' }),
      onEscape: () => runShortcut(ready, { type: 'back' }),
    };
  }

  function moodOf({ session, learning, chat }: ReadyState): ProfessorMood {
    const thread = learning && currentThread(session.saved.tutor, learning.subject.id);
    return professorMood(thread, chat.tutor.exchange, tutor.status);
  }

  function renderChat(ready: ReadyState): ReactNode {
    const { screen, chat } = ready;
    if (screen.name === 'professor') return null;
    const onExpand = () => dispatch({ type: 'open-professor' });
    return (
      <>
        {chat.isOpen && (
          <ChatPanel
            chat={chatOf(ready)}
            choices={isCourseScreen(screen) ? null : chatSubjects(ready)}
            size={chatSize}
            onResize={setChatSize}
            onExpand={onExpand}
          />
        )}
        <AssistantCorner
          locale={locale}
          mood={moodOf(ready)}
          isOpen={chat.isOpen}
          onToggle={() =>
            dispatch(chat.isOpen ? { type: 'close-chat' } : { type: 'open-chat', view: 'chat' })
          }
          onExpand={onExpand}
        />
      </>
    );
  }

  function renderScreen(): ReactNode {
    if (state.status === 'opening') {
      return page('MindMap', <p className="lead">{translate(locale, 'opening.text')}</p>);
    }
    if (state.status === 'error') {
      return page(
        translate(locale, 'error.title'),
        <>
          <Alert>{translate(locale, 'error.text')}</Alert>
          <button type="button" className="primary" onClick={() => dispatch({ type: 'open' })}>
            {translate(locale, 'error.retry')}
          </button>
        </>,
      );
    }
    const { screen, learning } = state;
    if (isCourseScreen(screen)) return learning && renderCourse(state, learning, screen);
    if (screen.name === 'professor') {
      // It moves the focus itself, to the question, so it does not take the title of the page.
      return (
        <ProfessorScreen
          chat={chatOf(state)}
          subjects={chatSubjects(state)}
          mood={moodOf(state)}
          onBack={() => dispatch({ type: 'back' })}
        />
      );
    }
    const content = renderContent(state, screen);
    switch (screen.name) {
      case 'assessments':
        return page(
          translate(locale, 'nav.assessments'),
          content,
          formatFullDay(locale, localDate(now)),
        );
      case 'calendar':
        return page(translate(locale, 'nav.calendar'), content, null, true);
      case 'new-subject':
        return page(translate(locale, 'newSubject.title'), content, null, true);
      case 'intake':
        return page(translate(locale, 'intake.title'), content, null, true);
      case 'data':
        return page(translate(locale, 'nav.settings'), content, null, true);
    }
  }

  function page(
    heading: string,
    content: ReactNode,
    subheading: string | null = null,
    canClose = false,
  ): ReactNode {
    return (
      <div className="page">
        {canClose && renderPanelBar()}
        <header>
          {/* The page of a new subject moves the focus itself, to its field. */}
          <h1 ref={screenName === 'new-subject' ? null : title} tabIndex={-1}>
            {heading}
          </h1>
          {subheading !== null && <p className="hint">{subheading}</p>}
        </header>
        {content}
      </div>
    );
  }

  function renderPanelBar(): ReactNode {
    const hasBack = state.status === 'ready' && screenBehind(state) !== null;
    return (
      <PanelBar
        locale={locale}
        onBack={hasBack ? () => dispatch({ type: 'back' }) : null}
        onClose={() => go(GROUND)}
      />
    );
  }

  function renderContent(
    ready: ReadyState,
    screen: Exclude<Screen, CourseScreen | { name: 'professor' }>,
  ): ReactNode {
    const { session, organizer } = ready;
    const { database, saved: data } = session;
    if (view === null) return null;
    const shared = {
      locale,
      subjects: data.subjects,
      state: organizer,
      view,
      onAction: (action: OrganizerAction) => dispatch({ type: 'organizer', action }),
      onChange: changeOrganizer,
    };
    switch (screen.name) {
      case 'calendar':
        return (
          <CalendarScreen
            {...shared}
            entries={data.organizer.entries}
            controls={calendar}
            onEscape={() => runShortcut(ready, { type: 'back' })}
          />
        );
      case 'assessments':
        return (
          <AssessmentsScreen
            {...shared}
            now={now}
            controls={assessmentForm}
            onAdd={addEntry}
            onEscape={() => runShortcut(ready, { type: 'back' })}
          />
        );
      case 'new-subject':
        return (
          <NewSubjectScreen
            locale={locale}
            subjects={data.subjects}
            controls={topics}
            onEscape={() => runShortcut(ready, { type: 'back' })}
          />
        );
      case 'intake':
        return (
          <IntakeScreen locale={locale} intake={intake} onOpenProvider={openProvider} onGo={go} />
        );
      case 'data':
        return (
          <DataScreen
            locale={locale}
            exporting={screen.exporting}
            importing={screen.importing}
            singleKeys={singleKeys}
            theme={themeChoice}
            onChoose={choose}
            onExport={() => exportFile(database, screen)}
            onChooseFile={(file) => checkFile(database, file)}
            onConfirm={() => importFile(database, screen)}
            onCancel={() => {
              if (screen.importing.status === 'ready') {
                dispatch({ type: 'import', state: { status: 'idle' } });
              }
            }}
            onOpenProvider={openProvider}
          />
        );
    }
  }

  function renderCourse(ready: ReadyState, learning: Learning, screen: CourseScreen): ReactNode {
    const { subject } = learning;
    const progress = progressOf(ready.session.saved.progress, subject.id);
    const { notice } = ready;
    const message = notice?.type === 'reviewed' ? reviewedText(notice, locale, now) : null;
    const openProgress = progress.get(openCard(ready)?.cardId ?? '') ?? null;
    const openTab = (tab: PracticeTab) =>
      tab === 'review' ? go('review') : dispatch({ type: 'open-exercises' });
    return (
      <CourseShell
        locale={locale}
        title={subject.title[locale]}
        subject={learning.topicId === null ? null : (ownerOf(ready)?.title[locale] ?? null)}
        titleRef={screen.name === 'study' ? null : title}
        mastery={masteryOf(ready.session.saved.progress, subject)}
        tab={tabOf(screen)}
        fileCount={subjectFiles(topicsOf(ready)).length}
        isFull={isFull}
        onBack={() => dispatch({ type: 'back' })}
        onClose={() => go(GROUND)}
        onTab={go}
      >
        {screen.name === 'map' ? (
          <MapScreen
            locale={locale}
            learning={learning}
            progress={progress}
            now={now}
            message={message}
            isFull={screen.isFull}
            titleRef={title}
            clearance={cornerClearance(ready.chat.isOpen, chatSize)}
            onFullScreen={() => dispatch({ type: 'full-screen', isFull: !screen.isFull })}
            onMap={(action) => dispatch({ type: 'map', action })}
            onRate={rate}
            onReadTopic={(topic) => dispatch({ type: 'read-topic', topic })}
            onShowTerm={(termId) => dispatch({ type: 'show-term', termId })}
          />
        ) : (
          <div className="course-content">{renderTab(screen)}</div>
        )}
      </CourseShell>
    );

    function renderTab(open: Exclude<CourseScreen, { name: 'map' }>): ReactNode {
      switch (open.name) {
        case 'topics':
          return (
            <TopicsScreen
              key={ownerOf(ready)?.id}
              locale={locale}
              topics={topicsOf(ready)}
              openId={open.openId}
              panel={open.panel}
              controls={topics}
              now={now}
              onOpen={(topicId) => dispatch({ type: 'open-topic', topicId })}
              onOpenMap={(topicId) => dispatch({ type: 'open-topic-map', topicId })}
              onOpenProvider={openProvider}
              onClosePanel={() => dispatch({ type: 'topics-panel', panel: null })}
              onEscape={() => runShortcut(ready, { type: 'back' })}
            />
          );
        case 'open-test':
          return (
            <OpenTestScreen
              locale={locale}
              subject={subject}
              topics={topicsOf(ready)}
              tests={ready.session.saved.openTests.filter((test) => test.subjectId === subject.id)}
              setup={open}
              panel={open.panel}
              controls={openTests}
              onSetup={(change) => dispatch({ type: 'open-test-setup', change })}
              onPanel={(panel) => dispatch({ type: 'open-test-panel', panel })}
              onOpenProvider={openProvider}
              onOpenTopics={() => go('topics')}
              onEscape={() => runShortcut(ready, { type: 'back' })}
            />
          );
        case 'study':
          return (
            <StudyScreen
              locale={locale}
              subject={subject}
              topic={open.topic}
              titleRef={title}
              step={open.step}
              progress={openProgress}
              now={now}
              onReveal={() => dispatch({ type: 'reveal' })}
              onRate={rate}
            />
          );
        case 'glossary':
          return (
            <GlossaryScreen
              locale={locale}
              subject={subject}
              progress={progress}
              termId={open.termId}
            />
          );
        case 'exercise':
        case 'review': {
          const queue = open.name === 'review' ? open.queue : dueCards(ready, now);
          return (
            <>
              <PracticeTabs
                locale={locale}
                current={open.name}
                counts={{ review: queue.length, exercise: subject.exercises.length }}
                onOpen={openTab}
              />
              {open.name === 'review' ? renderReview(open) : renderExercise(open)}
            </>
          );
        }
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
            onMore={() => go('review')}
            onMap={() => go('map')}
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

function tabOf({ name }: CourseScreen): CourseTab {
  switch (name) {
    case 'map':
    case 'study':
      return 'map';
    case 'topics':
      return 'topics';
    case 'open-test':
      return 'open-test';
    case 'review':
    case 'exercise':
      return 'review';
    case 'glossary':
      return 'glossary';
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
