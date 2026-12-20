import { type FormEvent, type RefObject, useEffect, useRef } from 'react';
import { exerciseCardId, topicCardId } from '../domain/cards/cards';
import { drawTask, type Task } from '../domain/exercises/task';
import type { Subject } from '../domain/knowledge/subject';
import type { CardProgress, ProgressByCard } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import { Alert } from './Alert';
import {
  type ExerciseAction,
  type ExerciseState,
  exerciseHints,
  exercisePosition,
  hasMoreHints,
  isClosed,
} from './exercise-state';
import {
  hintText,
  masteryText,
  promptText,
  queuedText,
  unitText,
  VERDICTS,
  verdictText,
} from './exercise-text';
import { SingleKeyHint, useSingleKeyShortcut } from './KeyHint';
import { Solution } from './Solution';

interface ExerciseScreenProps {
  readonly locale: Locale;
  readonly subject: Subject;
  readonly state: ExerciseState;
  readonly progress: ProgressByCard;
  readonly now: number;
  readonly onAction: (action: ExerciseAction) => void;
  readonly onAnswer: (text: string) => void;
}

export function ExerciseScreen(props: ExerciseScreenProps) {
  const { locale, subject, state, progress, now, onAction, onAnswer } = props;
  const { exercise, variant, attempt, isSolutionShown } = state;
  const { position, total } = exercisePosition(state, subject);
  const task = drawTask(exercise, variant);
  const topic = progress.get(topicCardId(exercise.topicId)) ?? null;
  const card = progress.get(exerciseCardId(exercise.id)) ?? null;

  const verdict = useRef<HTMLElement>(null);
  const solution = useRef<HTMLElement>(null);
  useEffect(() => {
    if (attempt !== null) verdict.current?.focus();
  }, [attempt]);
  useEffect(() => {
    if (isSolutionShown) solution.current?.focus();
  }, [isSolutionShown]);

  return (
    <div className="exercise" data-exercise-id={exercise.id} data-variant={variant}>
      <div className="exercise-place">
        <p>{translate(locale, 'exercise.position', { position, total })}</p>
        {attempt === null && card !== null && <Queued locale={locale} card={card} now={now} />}
        <div className="exercise-steps">
          <button
            type="button"
            data-action="previous-exercise"
            aria-label={translate(locale, 'exercise.previous')}
            aria-disabled={position === 1}
            onClick={() => onAction({ type: 'step', step: 'previous' })}
          >
            <span aria-hidden="true">←</span>
          </button>
          <button
            type="button"
            data-action="next-exercise"
            aria-label={translate(locale, 'exercise.next')}
            aria-disabled={position === total}
            onClick={() => onAction({ type: 'step', step: 'next' })}
          >
            <span aria-hidden="true">→</span>
          </button>
        </div>
      </div>
      <article className="exercise-card">
        <div className="exercise-heading">
          <h2>{exercise.title[locale]}</h2>
          <span className="badge variant">
            {translate(locale, 'exercise.variant', { variant })}
          </span>
        </div>
        {task === null ? (
          <Alert>{translate(locale, 'exercise.unsolvable')}</Alert>
        ) : (
          <p data-prompt>{promptText(task, locale)}</p>
        )}
        <AnswerForm
          locale={locale}
          state={state}
          canAnswer={task !== null && !isClosed(state)}
          onAction={onAction}
          onAnswer={onAnswer}
        />
        {attempt !== null && (
          <section
            ref={verdict}
            tabIndex={-1}
            className="verdict"
            data-verdict={attempt.outcome}
            aria-label={translate(locale, 'exercise.verdict')}
          >
            <p className="verdict-text">
              <span aria-hidden="true">{VERDICTS[attempt.outcome].glyph}</span>
              {verdictText(attempt.outcome, isSolutionShown, locale)}
            </p>
            {topic !== null && <p data-mastery={topic.mastery}>{masteryText(topic, locale)}</p>}
            {attempt.outcome !== 'correct' && card !== null && (
              <Queued locale={locale} card={card} now={now} />
            )}
          </section>
        )}
        {task !== null && (
          <Hints
            locale={locale}
            subject={subject}
            state={state}
            task={task}
            onShow={() => onAction({ type: 'hint' })}
          />
        )}
        {task !== null && attempt !== null && !isSolutionShown && (
          <div className="actions">
            <button
              type="button"
              data-action="show-solution"
              onClick={() => onAction({ type: 'solution' })}
            >
              {translate(locale, 'exercise.showSolution')}
            </button>
          </div>
        )}
        {task !== null && isSolutionShown && (
          <Solution locale={locale} task={task} blockRef={solution} />
        )}
      </article>
    </div>
  );
}

interface QueuedProps {
  readonly locale: Locale;
  readonly card: CardProgress;
  readonly now: number;
}

function Queued({ locale, card, now }: QueuedProps) {
  return (
    <p className="badge queued" data-queued={card.cardId}>
      <span aria-hidden="true">▲</span>
      {queuedText(card, locale, now)}
    </p>
  );
}

interface AnswerFormProps extends Pick<ExerciseScreenProps, 'locale' | 'onAction' | 'onAnswer'> {
  readonly state: ExerciseState;
  readonly canAnswer: boolean;
}

function AnswerForm({ locale, state, canAnswer, onAction, onAnswer }: AnswerFormProps) {
  const { exercise, variant, input } = state;
  const field = useRef<HTMLInputElement>(null);
  const isOpen = canAnswer && input !== 'saving';
  const unit = unitText(exercise.answer.unit);

  useEffect(() => {
    if (input === 'invalid') field.current?.focus();
  }, [input]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (isOpen) onAnswer(field.current?.value ?? '');
  }

  return (
    <form className="answer" data-input={input} onSubmit={submit}>
      <label htmlFor="exercise-answer">
        {unit === ''
          ? translate(locale, 'exercise.answer')
          : translate(locale, 'exercise.answerIn', { unit })}
      </label>
      <div className="answer-controls">
        {/* The key empties the field for new numbers. A failed save keeps what was typed. */}
        <input
          key={`${exercise.id}#${variant}`}
          ref={field}
          id="exercise-answer"
          type="text"
          className="text-field answer-field"
          data-action="answer"
          autoComplete="off"
          spellCheck={false}
          readOnly={!isOpen}
          aria-invalid={input === 'invalid'}
          aria-describedby={input === 'invalid' ? 'exercise-answer-problem' : undefined}
          onChange={() => {
            if (input !== 'ready') onAction({ type: 'input', input: 'ready' });
          }}
        />
        <button
          type="submit"
          className={canAnswer ? 'primary' : undefined}
          data-action="check-answer"
          aria-disabled={!isOpen}
        >
          {translate(locale, 'exercise.check')}
        </button>
        <button
          type="button"
          className={canAnswer ? undefined : 'primary'}
          data-action="new-numbers"
          aria-disabled={input === 'saving'}
          onClick={() => onAction({ type: 'new-numbers' })}
        >
          {translate(locale, 'exercise.newNumbers')}
        </button>
      </div>
      {input === 'invalid' && (
        <div id="exercise-answer-problem">
          <Alert>{translate(locale, 'exercise.invalid')}</Alert>
        </div>
      )}
      {input === 'failed' && <Alert>{translate(locale, 'exercise.saveFailed')}</Alert>}
    </form>
  );
}

interface HintsProps {
  readonly locale: Locale;
  readonly subject: Subject;
  readonly state: ExerciseState;
  readonly task: Task;
  readonly onShow: () => void;
}

function Hints({ locale, subject, state, task, onShow }: HintsProps) {
  const singleKey = useSingleKeyShortcut();
  const hints = exerciseHints(state, subject);
  const shown = state.hintsShown;
  const hasMore = hasMoreHints(state, subject);
  const box: RefObject<HTMLElement | null> = useRef(null);

  // The button that showed the last hint is gone.
  useEffect(() => {
    if (!hasMore && document.activeElement === document.body) box.current?.focus();
  }, [hasMore]);

  if (shown === 0 && !hasMore) return null;
  const keyHint = hasMore && <SingleKeyHint>{translate(locale, 'exercise.hintKey')}</SingleKeyHint>;
  return (
    <section
      ref={box}
      tabIndex={-1}
      className="hint-box"
      data-hints={shown}
      aria-label={translate(locale, 'exercise.hints')}
    >
      <div className="hint-heading">
        {shown > 0 && (
          <h3>
            {translate(locale, 'exercise.hint', { shown, total: hints.length })} {keyHint}
          </h3>
        )}
        {hasMore && (
          <button
            type="button"
            data-action="show-hint"
            aria-keyshortcuts={singleKey('H')}
            onClick={onShow}
          >
            {shown === 0 ? (
              <>
                {translate(locale, 'exercise.firstHint')} {keyHint}
              </>
            ) : (
              <>
                {translate(locale, 'exercise.nextHint')} <span aria-hidden="true">→</span>
              </>
            )}
          </button>
        )}
      </div>
      {hints.slice(0, shown).map((hint) => {
        const { text, formulas } = hintText(hint, task, locale);
        return (
          <div key={hint.kind} className="hint-text" data-hint={hint.kind}>
            <p>{text}</p>
            {formulas.map((formula) => (
              <p key={formula} className="formula">
                {formula}
              </p>
            ))}
          </div>
        );
      })}
    </section>
  );
}
