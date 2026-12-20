import { type ReactNode, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { dueAt, type Rating } from '../domain/fsrs/fsrs-state';
import { recordReview } from '../domain/progress/topic-progress';
import { type Locale, translate } from '../i18n/translate';
import type { LocalDatabase } from '../storage/database';
import { saveProgress } from '../storage/progress';
import { importSnapshot } from '../storage/snapshot';
import {
  type AppState,
  findProgress,
  type Notice,
  parentOf,
  type Screen,
  updateApp,
} from './app-state';
import { DataScreen } from './DataScreen';
import { checkImport, exportData, type ImportState } from './data-transfer';
import { StudyScreen } from './StudyScreen';
import { SubjectsScreen } from './SubjectsScreen';
import { openSession, readSavedData, type SavedData, saveLocale, saveTheme } from './session';
import { IS_MAC, modHint, type Shortcut, useShortcuts } from './shortcuts';
import { TopBar } from './TopBar';
import { TopicsScreen } from './TopicsScreen';
import { useSystemTheme } from './theme';
import { formatWhen } from './when';

const SYSTEM_LOCALE: Locale = navigator.language.startsWith('pl') ? 'pl' : 'en';

export function App() {
  const [state, dispatch] = useReducer(updateApp, { status: 'opening' });
  const now = useNow();
  const systemTheme = useSystemTheme();

  const saved = state.status === 'ready' ? state.session.saved : null;
  const locale = saved?.locale ?? SYSTEM_LOCALE;
  const theme = saved?.theme ?? systemTheme;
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
  const previousScreen = useRef(screenName);
  useLayoutEffect(() => {
    const previous = previousScreen.current;
    previousScreen.current = screenName;
    // At launch the user has not gone anywhere yet, so there is no focus to move.
    if (previous === screenName || (previous === 'opening' && screenName !== 'error')) return;
    title.current?.focus({ preventScroll: true });
    scrollTo(0, 0);
  }, [screenName]);

  useShortcuts((shortcut) => state.status === 'ready' && runShortcut(state.screen, shortcut));

  function runShortcut(screen: Screen, shortcut: Shortcut): boolean {
    switch (shortcut.type) {
      case 'data':
        dispatch({ type: 'show-data' });
        return true;
      case 'back':
        if (screen.name === 'data' && screen.importing.status === 'ready') {
          dispatch({ type: 'import', state: { status: 'idle' } });
          return true;
        }
        dispatch({ type: 'back' });
        return parentOf(screen) !== null;
      case 'rate':
        if (screen.name !== 'study' || screen.step === 'recall') return false;
        rate(shortcut.rating);
        return true;
    }
  }

  function choose(preference: Partial<Pick<SavedData, 'locale' | 'theme'>>) {
    if (state.status !== 'ready') return;
    const { database } = state.session;
    dispatch({ type: 'choose', preference });
    Promise.all([
      preference.locale && saveLocale(database, preference.locale),
      preference.theme && saveTheme(database, preference.theme),
    ]).catch((error: unknown) => {
      console.error('Saving a setting failed', error);
      dispatch({ type: 'setting-not-saved' });
    });
  }

  function rate(rating: Rating) {
    if (state.status !== 'ready' || state.screen.name !== 'study') return;
    const { session, screen } = state;
    if (screen.step !== 'open' && screen.step !== 'failed') return;
    const progress = recordReview(
      { subjectId: screen.subject.id, topicId: screen.topic.id },
      findProgress(session.saved.progress, screen.subject, screen.topic),
      rating,
      Date.now(),
    );
    dispatch({ type: 'study', step: 'saving' });
    saveProgress(session.database, progress).then(
      () => dispatch({ type: 'reviewed', progress }),
      (error: unknown) => {
        console.error('Saving a review failed', error);
        dispatch({ type: 'study', step: 'failed' });
      },
    );
  }

  return (
    <>
      <TopBar
        locale={locale}
        title={titleOf(state, locale)}
        titleRef={title}
        controls={
          state.status === 'ready'
            ? {
                theme,
                hasParent: parentOf(state.screen) !== null,
                onData: state.screen.name === 'data',
                onBack: () => dispatch({ type: 'back' }),
                onOpenData: () => dispatch({ type: 'show-data' }),
                onChoose: choose,
              }
            : null
        }
      />
      <main data-screen={screenName}>
        <p role="status" className="notice">
          {state.status === 'ready' && state.notice && noticeText(state.notice, locale, now)}
        </p>
        {renderScreen()}
      </main>
      {state.status === 'ready' && <ShortcutHints locale={locale} screen={state.screen} />}
    </>
  );

  function renderScreen(): ReactNode {
    if (state.status === 'opening') {
      return <p className="lead">{translate(locale, 'opening.text')}</p>;
    }
    if (state.status === 'error') {
      return (
        <>
          <p className="lead">{translate(locale, 'error.text')}</p>
          <button type="button" className="primary" onClick={() => dispatch({ type: 'open' })}>
            {translate(locale, 'error.retry')}
          </button>
        </>
      );
    }
    const { session, screen } = state;
    switch (screen.name) {
      case 'subjects':
        return (
          <SubjectsScreen
            locale={locale}
            saved={session.saved}
            onOpen={(subject) => dispatch({ type: 'show-topics', subject })}
          />
        );
      case 'topics':
        return (
          <TopicsScreen
            locale={locale}
            saved={session.saved}
            subject={screen.subject}
            now={now}
            onOpen={(topic) => dispatch({ type: 'show-topic', topic })}
          />
        );
      case 'study':
        return (
          <StudyScreen
            locale={locale}
            subject={screen.subject}
            topic={screen.topic}
            step={screen.step}
            progress={findProgress(session.saved.progress, screen.subject, screen.topic)}
            now={now}
            onReveal={() => dispatch({ type: 'study', step: 'open' })}
            onRate={rate}
          />
        );
      case 'data':
        return (
          <DataScreen
            locale={locale}
            exporting={screen.exporting}
            importing={screen.importing}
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

function ShortcutHints({ locale, screen }: { readonly locale: Locale; readonly screen: Screen }) {
  const hints = [
    { keys: modHint('D', IS_MAC), label: translate(locale, 'shortcuts.data') },
    ...(parentOf(screen) ? [{ keys: 'Esc', label: translate(locale, 'shortcuts.back') }] : []),
    ...(screen.name === 'study' && screen.step !== 'recall'
      ? [{ keys: modHint('1–4', IS_MAC), label: translate(locale, 'shortcuts.rate') }]
      : []),
  ];
  return (
    <footer>
      <h2 className="visually-hidden">{translate(locale, 'shortcuts.label')}</h2>
      <ul>
        {hints.map(({ keys, label }) => (
          <li key={keys}>
            <kbd>{keys}</kbd> {label}
          </li>
        ))}
      </ul>
    </footer>
  );
}

function titleOf(state: AppState, locale: Locale): string {
  if (state.status === 'opening') return 'mindmap';
  if (state.status === 'error') return translate(locale, 'error.title');
  const { screen } = state;
  switch (screen.name) {
    case 'subjects':
      return translate(locale, 'subjects.title');
    case 'topics':
      return screen.subject.title[locale];
    case 'study':
      return screen.topic.title[locale];
    case 'data':
      return translate(locale, 'data.title');
  }
}

function noticeText(notice: Notice, locale: Locale, now: number): string {
  if (notice.type === 'setting-not-saved') return translate(locale, 'notice.settingNotSaved');
  return translate(locale, 'notice.reviewed', {
    topic: notice.topic.title[locale],
    when: formatWhen(locale, dueAt(notice.progress.fsrs), now),
  });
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
