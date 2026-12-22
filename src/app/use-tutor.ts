import { useEffect, useRef } from 'react';
import type { AiFailureCode } from '../ai/ask-model';
import { keyAccountOf, type ProviderSettings } from '../domain/tutor/provider';
import type { TutorRequest } from '../domain/tutor/thread';
import type { Locale } from '../i18n/translate';
import { ApiKeySecret } from '../secrets/api-key-secret';
import {
  deleteApiKey,
  getApiKey,
  KeychainError,
  type KeychainErrorCode,
  setApiKey,
} from '../secrets/keychain';
import type { LocalDatabase } from '../storage/database';
import { saveProvider } from '../storage/tutor';
import { type AppAction, type AppState, isWriting, type ReadyState } from './app-state';
import { useOnline } from './online';
import {
  answerQuiz,
  askTutor,
  chooseTopic,
  type TutorIo,
  type TutorTurn,
  testConnection,
} from './tutor-session';
import {
  currentThread,
  formAccount,
  pendingMessage,
  type TutorScreen,
  type TutorStatus,
  tutorStatus,
} from './tutor-state';

export type KeyResult = 'saved' | 'removed' | KeychainErrorCode;

export interface TutorControls {
  readonly status: TutorStatus;
  readonly ask: (request: TutorRequest, text: string) => void;
  readonly askAgain: () => void;
  readonly cancel: () => void;
  readonly chooseTopic: (topicId: string) => void;
  readonly answerQuiz: (position: number, chosenId: string) => void;
  readonly saveSettings: (settings: ProviderSettings) => Promise<boolean>;
  readonly saveKey: (account: string, apiKey: string) => Promise<KeyResult>;
  readonly removeKey: (account: string) => Promise<KeyResult>;
  readonly test: (
    settings: ProviderSettings,
    typedKey: string,
    signal: AbortSignal,
  ) => Promise<'ok' | AiFailureCode>;
}

/** The Tutor's I/O: requests to the model, SQLite, the keychain and the network status. */
export function useTutor(
  state: AppState,
  locale: Locale,
  dispatch: (action: AppAction) => void,
): TutorControls {
  const isOnline = useOnline();
  const ready = state.status === 'ready' ? state : null;
  const screen: TutorScreen | null = ready?.chat.isOpen ? ready.chat.tutor : null;
  const provider = ready?.session.saved.tutor.provider ?? null;

  // An answer that arrives after the student has left the conversation would wait where nobody
  // looks. One that arrives while the app reads its data again would be missing from what it read.
  const request = useRef<AbortController | null>(null);
  const isLive = screen !== null && ready !== null && !isReloading(ready);
  const conversation = isLive ? (ready.learning?.subject.id ?? null) : null;
  useEffect(() => {
    if (conversation === null) return;
    return () => request.current?.abort();
  }, [conversation]);

  const unchecked = uncheckedAccounts(screen, provider).join('\n');
  useEffect(() => {
    for (const account of unchecked === '' ? [] : unchecked.split('\n')) {
      getApiKey(account).then(
        (secret) => checked(account, secret === null ? 'missing' : 'saved'),
        () => checked(account, 'unavailable'),
      );
    }
    function checked(account: string, check: 'saved' | 'missing' | 'unavailable') {
      dispatch({ type: 'tutor', action: { type: 'key-checked', account, check } });
    }
  }, [unchecked, dispatch]);

  const ioOf = (database: LocalDatabase): TutorIo => ({
    database,
    readKey: getApiKey,
    isOnline: () => navigator.onLine,
    now: Date.now,
    random: Math.random,
    newId: () => crypto.randomUUID(),
    report: dispatch,
  });

  function turn(): TutorTurn | null {
    if (ready === null || ready.learning === null || provider === null) return null;
    const { subject } = ready.learning;
    const { saved } = ready.session;
    const thread = currentThread(saved.tutor, subject.id);
    return { subject, locale, settings: provider, thread, progress: saved.progress };
  }

  // A double click comes before the first click's `asking` or `saving` has rendered, and would
  // answer a quiz question twice from the same thread: two reviews of one card.
  const isBusy = useRef(false);

  /** One request at a time, so every step builds on the thread the last one saved. */
  function whenIdle(run: (current: TutorTurn, io: TutorIo) => Promise<void>): void {
    const current = turn();
    const step = screen?.exchange.step;
    if (ready === null || current === null || step === 'asking' || step === 'saving') return;
    if (isBusy.current || isWriting(ready)) return;
    isBusy.current = true;
    void run(current, ioOf(ready.session.database)).finally(() => {
      isBusy.current = false;
    });
  }

  function ask(asked: TutorRequest, text: string) {
    whenIdle((current, io) => {
      const controller = new AbortController();
      request.current = controller;
      return askTutor(current, asked, text, io, controller.signal);
    });
  }

  return {
    status: screen === null ? 'off' : tutorStatus(provider, screen, isOnline),
    ask,
    askAgain: () => {
      const pending = pendingMessage(turn()?.thread ?? null);
      if (pending !== null) ask(pending.request, pending.text);
    },
    cancel: () => request.current?.abort(),
    chooseTopic: (topicId) => whenIdle((current, io) => chooseTopic(current, topicId, io)),
    answerQuiz: (position, chosenId) =>
      whenIdle((current, io) => answerQuiz(current, position, chosenId, io)),
    saveSettings: async (settings) => {
      if (ready === null) return false;
      try {
        await saveProvider(ready.session.database, settings);
      } catch (error) {
        console.error('Saving the Tutor provider failed', error);
        return false;
      }
      dispatch({ type: 'provider-saved', provider: settings });
      return true;
    },
    saveKey: (account, apiKey) =>
      changeKey(
        account,
        'saved',
        () => setApiKey(account, new ApiKeySecret(apiKey.trim())),
        dispatch,
      ),
    removeKey: (account) => changeKey(account, 'removed', () => deleteApiKey(account), dispatch),
    test: (settings, typedKey, signal) => {
      const typed = typedKey.trim() === '' ? null : new ApiKeySecret(typedKey.trim());
      const isOnlineNow = () => navigator.onLine;
      return testConnection(settings, typed, { readKey: getApiKey, isOnline: isOnlineNow }, signal);
    },
  };
}

/** An import and an applied study set both end with a fresh copy of everything that is saved. */
function isReloading({ screen }: ReadyState): boolean {
  return (
    (screen.name === 'data' && screen.importing.status === 'importing') ||
    (screen.name === 'intake' && screen.applying === 'saving')
  );
}

/** The saved provider's account, and the one in the form while the student edits it. */
function uncheckedAccounts(
  screen: TutorScreen | null,
  provider: ProviderSettings | null,
): readonly string[] {
  if (screen === null) return [];
  const accounts = [
    provider === null ? null : keyAccountOf(provider),
    screen.view === 'provider' ? formAccount(screen.form) : null,
  ];
  return [...new Set(accounts)].flatMap((account) =>
    account === null || screen.keys.has(account) ? [] : [account],
  );
}

/** Keychain errors carry a code only, so nothing about the key reaches the screen or the log. */
async function changeKey(
  account: string,
  result: 'saved' | 'removed',
  change: () => Promise<void>,
  dispatch: (action: AppAction) => void,
): Promise<KeyResult> {
  try {
    await change();
  } catch (error) {
    return error instanceof KeychainError ? error.code : 'failed';
  }
  const check = result === 'saved' ? 'saved' : 'missing';
  dispatch({ type: 'tutor', action: { type: 'key-checked', account, check } });
  return result;
}
