import { type FormEvent, type KeyboardEvent, useEffect, useRef } from 'react';
import type { GlossaryTerm, Subject } from '../domain/knowledge/subject';
import { findTerms } from '../domain/tutor/glossary-terms';
import type { ProviderSettings } from '../domain/tutor/provider';
import { quizExercise } from '../domain/tutor/quiz';
import type { TutorMessage, TutorThread } from '../domain/tutor/thread';
import { pinnedTopic } from '../domain/tutor/topics';
import { type Locale, type MessageKey, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { Icon } from './Icon';
import { providerLabel } from './ProviderView';
import {
  type OpenTerm,
  pendingMessage,
  type QuizView,
  quizOf,
  type TutorAction,
  type TutorScreen,
  type TutorStatus,
  topicChips,
} from './tutor-state';
import type { TutorControls } from './use-tutor';

const BUTTON_REQUESTS = ['simpler', 'example', 'analogy'] as const;
const MAX_QUESTION_LENGTH = 2000;

const STATUS_CARDS = {
  off: { title: 'tutor.off.title', text: 'tutor.off.text' },
  'no-key': { title: 'tutor.noKey.title', text: 'tutor.noKey.text' },
  offline: { title: 'tutor.offline.title', text: 'tutor.offline.text' },
} satisfies Record<Exclude<TutorStatus, 'ready'>, Record<'title' | 'text', MessageKey>>;

interface ConversationProps {
  readonly locale: Locale;
  readonly subject: Subject;
  readonly thread: TutorThread | null;
  readonly provider: ProviderSettings | null;
  readonly screen: TutorScreen;
  readonly controls: TutorControls;
  readonly onAction: (action: TutorAction) => void;
  readonly onOpenProvider: () => void;
}

export function Conversation({
  locale,
  subject,
  thread,
  provider,
  screen,
  controls,
  onAction,
  onOpenProvider,
}: ConversationProps) {
  const { status } = controls;
  const { exchange, draft, term } = screen;
  const isBusy = exchange.step === 'asking' || exchange.step === 'saving';
  const messages = thread?.messages ?? [];
  const pending = pendingMessage(thread);
  const quiz = quizOf(thread);
  const hasReply = messages.some(({ role }) => role === 'tutor');
  const pinned = thread === null ? null : pinnedTopic(subject, thread);
  const chips = topicChips(subject, thread, locale);
  const t = (key: MessageKey, values?: Record<string, string | number>) =>
    translate(locale, key, values);

  // The newest message and the quiz stay in view, as in any chat.
  const end = useRef<HTMLDivElement>(null);
  const answered = quiz?.quiz.questions.filter(({ chosenId }) => chosenId !== null).length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length, quiz?.quiz.askedAt, answered, exchange.step]);

  // A definition takes the focus when it opens, and closing it gives the focus back to its term. One
  // that was open before the chat moved to another place on the screen leaves the focus alone.
  const chat = useRef<HTMLElement>(null);
  const shownTerm = useRef(term);
  useEffect(() => {
    const changed = term ?? shownTerm.current;
    if (term === shownTerm.current || changed === null) return;
    shownTerm.current = term;
    const { sentAt, termId } = changed;
    const target = term === null ? `[data-term-chip="${termId}"]` : '[data-term-popover]';
    chat.current
      ?.querySelector<HTMLElement>(`[data-sent-at="${sentAt}"]`)
      ?.querySelector<HTMLElement>(target)
      ?.focus();
  }, [term]);

  function send() {
    if (draft.trim() !== '') controls.ask('question', draft);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    send();
  }

  function sendOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    send();
  }

  return (
    <section ref={chat} className="tutor-chat" aria-labelledby="chat-title">
      <h2 id="chat-title" className="visually-hidden" tabIndex={-1} data-view-title>
        {t('tutor.chat')}
      </h2>
      {status !== 'ready' && (
        <div className="tutor-card" data-status-card={status}>
          <h3>{t(STATUS_CARDS[status].title)}</h3>
          <p>
            {t(STATUS_CARDS[status].text, {
              provider: provider === null ? '' : providerLabel(provider.provider, locale),
            })}
          </p>
          <button
            type="button"
            className="primary"
            data-action="tutor-provider"
            onClick={onOpenProvider}
          >
            {t('tutor.openProvider')}
          </button>
        </div>
      )}
      {pinned !== null && (
        <p className="pinned-topic" data-pinned-topic={pinned.id}>
          <span className="pin" aria-hidden="true" />
          <span className="visually-hidden">{t('tutor.pinned')}: </span>
          {pinned.title[locale]}
        </p>
      )}
      {messages.length === 0 && status === 'ready' && (
        <p className="hint">{t('tutor.empty', { subject: subject.title[locale] })}</p>
      )}
      {messages.length > 0 && (
        <ol className="messages">
          {messages.map((message) => (
            <Message
              key={message.sentAt}
              locale={locale}
              message={message}
              glossary={subject.glossary}
              term={term?.sentAt === message.sentAt ? term : null}
              onTerm={(opened) => onAction({ type: 'open-term', term: opened })}
              onCloseTerm={() => onAction({ type: 'close-term' })}
            />
          ))}
        </ol>
      )}
      {quiz !== null && (
        <QuizCard
          locale={locale}
          view={quiz}
          glossary={subject.glossary}
          isBusy={isBusy}
          onAnswer={controls.answerQuiz}
        />
      )}
      {exchange.step === 'asking' && (
        <div className="tutor-wait">
          <p role="status">{t('tutor.asking')}</p>
          <button type="button" data-action="cancel-question" onClick={controls.cancel}>
            {t('tutor.cancel')}
          </button>
        </div>
      )}
      {exchange.step === 'failed' && (
        <div data-tutor-failure={exchange.failure}>
          <Alert>{t(`tutor.failure.${exchange.failure}`)}</Alert>
        </div>
      )}
      {pending !== null && !isBusy && status === 'ready' && (
        <div className="tutor-wait">
          <p className="hint">{t('tutor.pending')}</p>
          <button type="button" data-action="ask-again" onClick={controls.askAgain}>
            {t('tutor.askAgain')}
          </button>
        </div>
      )}
      {chips !== null && (
        <section className="chat-chips" aria-labelledby="chips-title">
          <h3 id="chips-title" className="side-label">
            {t(`tutor.chips.${chips.kind}`)}
          </h3>
          <ul className="topic-chips" data-chips={chips.kind}>
            {chips.topicIds.map((topicId) => (
              <li key={topicId}>
                <button
                  type="button"
                  className="topic-chip"
                  data-topic-chip={topicId}
                  disabled={isBusy}
                  onClick={() => controls.chooseTopic(topicId)}
                >
                  <span aria-hidden="true">→ </span>
                  {subject.topics.find(({ id }) => id === topicId)?.title[locale]}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {status === 'ready' && (
        <fieldset className="chip-row">
          <legend className="visually-hidden">{t('tutor.pedagogy')}</legend>
          {BUTTON_REQUESTS.map((request) => (
            <button
              key={request}
              type="button"
              data-action={`ask-${request}`}
              disabled={!hasReply || isBusy}
              onClick={() => controls.ask(request, '')}
            >
              {t(`tutor.${request}`)}
            </button>
          ))}
        </fieldset>
      )}
      <div ref={end} />
      {status === 'ready' && (
        <form className="composer" onSubmit={submit}>
          <label htmlFor="tutor-question" className="visually-hidden">
            {t('tutor.question')}
          </label>
          <div className="composer-row">
            <textarea
              id="tutor-question"
              className="composer-field"
              data-action="tutor-question"
              rows={1}
              maxLength={MAX_QUESTION_LENGTH}
              placeholder={
                pinned === null
                  ? t('tutor.placeholder')
                  : t('tutor.placeholderTopic', { topic: pinned.title[locale] })
              }
              aria-describedby="composer-hint"
              readOnly={exchange.step === 'saving'}
              value={draft}
              onChange={({ currentTarget: { value } }) => onAction({ type: 'type', draft: value })}
              onKeyDown={sendOnEnter}
            />
            <button
              type="submit"
              className="primary send"
              data-action="send-question"
              aria-label={t('tutor.send')}
              disabled={isBusy}
            >
              <Icon name="send" />
            </button>
          </div>
          <p id="composer-hint" className="hint">
            {t(
              quiz !== null && quiz.position !== 'done' ? 'tutor.quiz.leave' : 'tutor.composerHint',
            )}
          </p>
        </form>
      )}
    </section>
  );
}

interface MessageProps {
  readonly locale: Locale;
  readonly message: TutorMessage;
  readonly glossary: readonly GlossaryTerm[];
  readonly term: OpenTerm | null;
  readonly onTerm: (term: OpenTerm) => void;
  readonly onCloseTerm: () => void;
}

function Message({ locale, message, glossary, term, onTerm, onCloseTerm }: MessageProps) {
  const { role, request, text, sentAt } = message;
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(
    sentAt,
  );
  const termIds =
    role === 'tutor'
      ? [...new Set(findTerms(text, glossary, locale).map(({ termId }) => termId))]
      : [];
  const terms = termIds.flatMap((id) => glossary.find((item) => item.id === id) ?? []);
  const open = terms.find(({ id }) => id === term?.termId) ?? null;
  const popoverId = (termId: string) => `term-${sentAt}-${termId}`;

  return (
    <li
      className="message"
      data-message
      data-role={role}
      data-request={request ?? undefined}
      data-sent-at={sentAt}
    >
      <p className="message-meta">
        {translate(locale, role === 'tutor' ? 'tutor.tutor' : 'tutor.you')} · {time}
      </p>
      <p className="message-text">
        {request === null || request === 'question'
          ? text
          : translate(locale, `tutor.request.${request}`)}
      </p>
      {terms.length > 0 && (
        <div className="message-terms">
          <p className="hint">{translate(locale, 'tutor.terms')}</p>
          <div className="chip-row">
            {terms.map(({ id, term: name }) => (
              <button
                key={id}
                type="button"
                className="term-chip"
                data-term-chip={id}
                aria-expanded={open?.id === id}
                aria-controls={open?.id === id ? popoverId(id) : undefined}
                onClick={() => onTerm({ sentAt, termId: id })}
              >
                {name[locale]}
              </button>
            ))}
          </div>
        </div>
      )}
      {open !== null && (
        <TermPopover id={popoverId(open.id)} locale={locale} term={open} onClose={onCloseTerm} />
      )}
    </li>
  );
}

interface TermPopoverProps {
  readonly id: string;
  readonly locale: Locale;
  readonly term: GlossaryTerm;
  readonly onClose: () => void;
}

/** Not modal: the conversation stays usable. Escape closes it before the chat. */
function TermPopover({ id, locale, term, onClose }: TermPopoverProps) {
  return (
    <div
      id={id}
      className="term-popover"
      role="dialog"
      aria-labelledby={`${id}-title`}
      tabIndex={-1}
      data-term-popover={term.id}
    >
      <div className="term-popover-heading">
        <span className="badge glossary-badge">{translate(locale, 'tutor.glossary')}</span>
        <h3 id={`${id}-title`}>{term.term[locale]}</h3>
        <button
          type="button"
          className="close-term"
          data-action="close-term"
          aria-label={translate(locale, 'tutor.closeTerm')}
          aria-keyshortcuts="Escape"
          onClick={onClose}
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>
      <p>{term.definition[locale]}</p>
    </div>
  );
}

interface QuizCardProps {
  readonly locale: Locale;
  readonly view: QuizView;
  readonly glossary: readonly GlossaryTerm[];
  readonly isBusy: boolean;
  readonly onAnswer: (position: number, chosenId: string) => void;
}

function QuizCard({ locale, view: { quiz, position }, glossary, isBusy, onAnswer }: QuizCardProps) {
  const total = quiz.questions.length;
  const answered = quiz.questions.filter(({ chosenId }) => chosenId !== null);
  const score = answered.filter(({ chosenId, termId }) => chosenId === termId).length;
  const name = (id: string) => glossary.find((item) => item.id === id)?.term[locale] ?? id;
  const current = position === 'done' ? null : quiz.questions[position];
  const exercise =
    current === undefined || current === null ? null : quizExercise(current, glossary, locale);

  // Each answer replaces the buttons, so the focus moves on to what comes next.
  const next = useRef<HTMLHeadingElement>(null);
  const shown = useRef(position);
  useEffect(() => {
    if (shown.current === position) return;
    shown.current = position;
    next.current?.focus();
  }, [position]);

  return (
    <section
      className="tutor-quiz"
      data-quiz
      data-position={position}
      aria-labelledby="quiz-banner"
    >
      <p id="quiz-banner" className="quiz-banner">
        {translate(locale, 'tutor.quiz.banner')}
      </p>
      {answered.length > 0 && (
        <ol className="quiz-answers">
          {answered.map(({ termId, chosenId }) => {
            const isRight = chosenId === termId;
            return (
              <li
                key={termId}
                className="quiz-answer"
                data-quiz-answer={isRight ? 'right' : 'wrong'}
              >
                <span aria-hidden="true">{isRight ? '✓' : '✗'}</span>
                {isRight
                  ? translate(locale, 'tutor.quiz.right', { term: name(termId) })
                  : translate(locale, 'tutor.quiz.wrong', {
                      chosen: name(chosenId ?? ''),
                      term: name(termId),
                    })}
              </li>
            );
          })}
        </ol>
      )}
      {typeof position === 'number' && current && exercise !== null && (
        <div className="quiz-question">
          <p className="side-label">
            {translate(locale, 'tutor.quiz.position', { position: position + 1, total })}
          </p>
          <h3 ref={next} tabIndex={-1}>
            {translate(locale, 'tutor.quiz.prompt')}
          </h3>
          <blockquote className="quiz-definition">{exercise.prompt}</blockquote>
          <fieldset className="quiz-options">
            <legend className="visually-hidden">{translate(locale, 'tutor.quiz.options')}</legend>
            {current.optionIds.map((id, index) => (
              <button
                key={id}
                type="button"
                className="quiz-option"
                data-quiz-option={id}
                disabled={isBusy}
                onClick={() => onAnswer(position, id)}
              >
                {exercise.options[index]}
              </button>
            ))}
          </fieldset>
        </div>
      )}
      {position === 'done' && (
        <div className="quiz-summary">
          <h3 ref={next} tabIndex={-1}>
            {translate(locale, 'tutor.quiz.score', { score, total })}
          </h3>
          <p>{translate(locale, score < total ? 'tutor.quiz.review' : 'tutor.quiz.perfect')}</p>
        </div>
      )}
    </section>
  );
}
