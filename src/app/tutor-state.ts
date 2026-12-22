import type { AiFailureCode } from '../ai/ask-model';
import { decode } from '../domain/decoding/decoder';
import type { Subject } from '../domain/knowledge/subject';
import {
  CLOUD_PROVIDERS,
  keyAccountOf,
  LOCAL_BASE_URLS,
  LOCAL_PROVIDERS,
  type LocalProvider,
  type ProviderSettings,
  providerSettings,
} from '../domain/tutor/provider';
import { questionsOf } from '../domain/tutor/questions';
import type {
  Quiz,
  TutorChange,
  TutorData,
  TutorMessage,
  TutorThread,
} from '../domain/tutor/thread';
import { pinnedTopic, rankTopics } from '../domain/tutor/topics';
import { applyTutorChange } from '../domain/tutor/tutor-machine';
import type { Locale } from '../i18n/translate';

export type ProviderName = ProviderSettings['provider'];

/** In the order of the provider view: services on the internet, apps on this computer, any other. */
export const PROVIDER_NAMES: readonly ProviderName[] = [
  ...CLOUD_PROVIDERS,
  ...LOCAL_PROVIDERS,
  'custom',
];

export type TutorView = 'chat' | 'provider';

export type TutorFailure = AiFailureCode | 'pasted-key' | 'not-saved';

/** `saving` writes to SQLite and holds the app where it is; `asking` waits for the model and can be left. */
export type Exchange =
  | { readonly step: 'idle' | 'asking' | 'saving' }
  | { readonly step: 'failed'; readonly failure: TutorFailure };

/** What the OS keychain answered for one account. */
export type KeyCheck = 'saved' | 'missing' | 'unavailable';
export type KeyStatus = KeyCheck | 'checking' | 'not-needed';

/** `ready` is the only status that sends questions. The others never block the rest of the app. */
export type TutorStatus = 'off' | 'no-key' | 'offline' | 'ready';

export type ProfessorMood = 'neutral' | 'explaining' | 'encouraging' | 'quiz_challenging';

/** The text of the provider form. It becomes `ProviderSettings` only through `settingsOf`. */
export interface ProviderForm {
  readonly provider: ProviderName;
  readonly model: string;
  readonly baseUrl: string;
}

export type ProviderField = 'model' | 'baseUrl';

/** A glossary term under one message. `sentAt` names the message, because it is unique in a thread. */
export interface OpenTerm {
  readonly sentAt: number;
  readonly termId: string;
}

export interface TutorScreen {
  readonly view: TutorView;
  readonly draft: string;
  readonly exchange: Exchange;
  readonly term: OpenTerm | null;
  /** Read once per account while the chat is open, so the keychain stays shut until then. */
  readonly keys: ReadonlyMap<string, KeyCheck>;
  readonly form: ProviderForm;
}

export type TutorAction =
  | { readonly type: 'type'; readonly draft: string }
  | { readonly type: 'show'; readonly view: TutorView }
  | { readonly type: 'exchange'; readonly exchange: Exchange }
  /** The typed question is saved, so the composer is free for the next one. */
  | { readonly type: 'sent' }
  | { readonly type: 'open-term'; readonly term: OpenTerm }
  | { readonly type: 'close-term' }
  | { readonly type: 'key-checked'; readonly account: string; readonly check: KeyCheck }
  | {
      readonly type: 'choose-provider';
      readonly provider: ProviderName;
      readonly saved: ProviderSettings | null;
    }
  | { readonly type: 'edit-form'; readonly field: ProviderField; readonly value: string };

export const IDLE: Exchange = { step: 'idle' };

const MAX_TOPIC_CHIPS = 3;

export function startTutor(saved: ProviderSettings | null): TutorScreen {
  return {
    view: 'chat',
    draft: '',
    exchange: IDLE,
    term: null,
    keys: new Map(),
    form: formOf(saved),
  };
}

/** What the student typed is still there. The keychain may have changed since the last time. */
export function openTutor(screen: TutorScreen, view: TutorView): TutorScreen {
  return { ...screen, view, term: null, keys: new Map() };
}

/** What is open or went wrong in one subject's conversation means nothing in another. */
export function changeTutorSubject(screen: TutorScreen): TutorScreen {
  const { exchange } = screen;
  // A pasted key is about the text in the composer, which stays.
  const isOver = exchange.step === 'failed' && exchange.failure !== 'pasted-key';
  return { ...screen, term: null, exchange: isOver ? IDLE : exchange };
}

/** The form follows an imported provider, unless the student has started to change it. */
export function withImportedProvider(
  screen: TutorScreen,
  before: ProviderSettings | null,
  after: ProviderSettings | null,
): TutorScreen {
  const old = formOf(before);
  const isUntouched = (['provider', 'model', 'baseUrl'] as const).every(
    (field) => screen.form[field] === old[field],
  );
  return isUntouched ? { ...screen, form: formOf(after) } : screen;
}

export function updateTutor(screen: TutorScreen, action: TutorAction): TutorScreen {
  switch (action.type) {
    case 'type': {
      const { exchange } = screen;
      const isPasted = exchange.step === 'failed' && exchange.failure === 'pasted-key';
      return { ...screen, draft: action.draft, exchange: isPasted ? IDLE : exchange };
    }
    case 'show':
      return { ...screen, view: action.view, term: null };
    case 'exchange':
      return { ...screen, exchange: action.exchange };
    case 'sent':
      return { ...screen, draft: '' };
    case 'open-term': {
      const { term } = action;
      const isOpen = screen.term?.sentAt === term.sentAt && screen.term.termId === term.termId;
      return { ...screen, term: isOpen ? null : term };
    }
    case 'close-term':
      return screen.term === null ? screen : { ...screen, term: null };
    case 'key-checked':
      return { ...screen, keys: new Map(screen.keys).set(action.account, action.check) };
    case 'choose-provider': {
      const { provider, saved } = action;
      if (provider === screen.form.provider) return screen;
      const form = saved?.provider === provider ? formOf(saved) : emptyForm(provider);
      return { ...screen, form };
    }
    case 'edit-form':
      return { ...screen, form: { ...screen.form, [action.field]: action.value } };
  }
}

function formOf(saved: ProviderSettings | null): ProviderForm {
  if (saved === null) return emptyForm('ollama');
  return { provider: saved.provider, model: saved.model, baseUrl: saved.baseUrl ?? '' };
}

/** A local app gets the address where it listens. No model name is guessed. */
function emptyForm(provider: ProviderName): ProviderForm {
  return { provider, model: '', baseUrl: isLocal(provider) ? LOCAL_BASE_URLS[provider] : '' };
}

export function isLocal(provider: ProviderName): provider is LocalProvider {
  return LOCAL_PROVIDERS.some((local) => local === provider);
}

export function isCloud(provider: ProviderName): boolean {
  return CLOUD_PROVIDERS.some((cloud) => cloud === provider);
}

export type FormReading =
  | { readonly ok: true; readonly settings: ProviderSettings }
  | { readonly ok: false; readonly fields: readonly ProviderField[] };

export function settingsOf(form: ProviderForm): FormReading {
  const decoded = decodeForm(form);
  if (decoded.ok) return { ok: true, settings: decoded.value };
  const fields = (['model', 'baseUrl'] as const).filter((field) =>
    decoded.problems.some(({ path }) => path === field),
  );
  // The decoder checks the address only once the model name is right, so it is checked on its own.
  const isAddressWrong = !fields.includes('baseUrl') && !decodeForm(withAnyModel(form)).ok;
  return { ok: false, fields: isAddressWrong ? [...fields, 'baseUrl'] : fields };
}

/** The keychain account of the form, or null while the form has no valid address. */
export function formAccount(form: ProviderForm): string | null {
  const decoded = decodeForm(withAnyModel(form));
  return decoded.ok ? keyAccountOf(decoded.value) : null;
}

function decodeForm({ provider, model, baseUrl }: ProviderForm) {
  return decode(providerSettings, {
    provider,
    model: model.trim(),
    baseUrl: isCloud(provider) ? null : baseUrl.trim().replace(/\/+$/, ''),
  });
}

/** Only the provider and the address name the account, so any valid model name stands in. */
function withAnyModel(form: ProviderForm): ProviderForm {
  return { ...form, model: 'model' };
}

export function keyStatusOf(screen: TutorScreen, account: string | null): KeyStatus {
  if (account === null) return 'not-needed';
  return screen.keys.get(account) ?? 'checking';
}

/** Ollama, LM Studio and a custom server on plain HTTP all run on this computer. */
export function isRemote({ baseUrl }: ProviderSettings): boolean {
  return baseUrl === null || baseUrl.startsWith('https://');
}

export function tutorStatus(
  saved: ProviderSettings | null,
  screen: TutorScreen,
  isOnline: boolean,
): TutorStatus {
  if (saved === null) return 'off';
  // Only the services on the internet need a key. A custom server may take one or not.
  const key = keyStatusOf(screen, keyAccountOf(saved));
  if (saved.baseUrl === null && (key === 'missing' || key === 'unavailable')) return 'no-key';
  return isRemote(saved) && !isOnline ? 'offline' : 'ready';
}

/** The latest thread of the subject: the one the student goes on with. */
export function currentThread(tutor: TutorData, subjectId: string): TutorThread | null {
  return tutor.threads.reduce<TutorThread | null>(
    (latest, thread) =>
      thread.subjectId === subjectId && thread.startedAt >= (latest?.startedAt ?? 0)
        ? thread
        : latest,
    null,
  );
}

export function withTutorChanges(tutor: TutorData, changes: readonly TutorChange[]): TutorData {
  let { threads } = tutor;
  for (const change of changes) {
    threads =
      change.type === 'start-thread'
        ? [...threads.filter(({ id }) => id !== change.thread.id), change.thread]
        : threads.map((thread) =>
            thread.id === change.threadId ? applyTutorChange(thread, change) : thread,
          );
  }
  return { ...tutor, threads };
}

/** The student's message that has no answer yet: after a failure, a cancel or a restart. */
export function pendingMessage(
  thread: TutorThread | null,
): Extract<TutorMessage, { role: 'student' }> | null {
  const last = thread?.messages.at(-1);
  if (last?.role !== 'student') return null;
  return last.sentAt > (thread?.quizzes.at(-1)?.askedAt ?? 0) ? last : null;
}

export interface QuizView {
  readonly quiz: Quiz;
  /** The question to answer now, or `done` once all are answered. */
  readonly position: number | 'done';
}

/** The latest quiz while nothing was said after it, so its summary stays until the next question. */
export function quizOf(thread: TutorThread | null): QuizView | null {
  const quiz = thread?.quizzes.at(-1);
  if (thread === null || quiz === undefined) return null;
  if ((thread.messages.at(-1)?.sentAt ?? 0) > quiz.askedAt) return null;
  const position = quiz.questions.findIndex(({ chosenId }) => chosenId === null);
  return { quiz, position: position === -1 ? 'done' : position };
}

export function professorMood(
  thread: TutorThread | null,
  exchange: Exchange,
  status: TutorStatus,
): ProfessorMood {
  const quiz = quizOf(thread);
  if (quiz !== null && quiz.position !== 'done') return 'quiz_challenging';
  if (exchange.step === 'failed' || status !== 'ready') return 'neutral';
  if (exchange.step === 'asking' || thread?.messages.at(-1)?.role === 'tutor') return 'explaining';
  return quiz?.position === 'done' ? 'encouraging' : 'neutral';
}

export interface TopicChips {
  /** `fallback` while no topic is pinned, `related` to switch the pinned one. */
  readonly kind: 'fallback' | 'related';
  readonly topicIds: readonly string[];
}

/** Derived from the latest question once the tutor has answered, so nothing about them is stored. */
export function topicChips(
  subject: Subject,
  thread: TutorThread | null,
  locale: Locale,
): TopicChips | null {
  if (thread === null || !thread.messages.some(({ role }) => role === 'tutor')) return null;
  const question = questionsOf(thread.messages, locale).at(-1);
  if (question === undefined) return null;
  const pinned = pinnedTopic(subject, thread)?.id ?? null;
  const topicIds = rankTopics(subject, question.text, locale)
    .filter((id) => id !== pinned)
    .slice(0, MAX_TOPIC_CHIPS);
  if (topicIds.length === 0) return null;
  return { kind: pinned === null ? 'fallback' : 'related', topicIds };
}
