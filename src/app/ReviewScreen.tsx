import { type ReactNode, useEffect, useRef } from 'react';
import type { Card } from '../domain/cards/cards';
import { drawTask, type Task } from '../domain/exercises/task';
import type { Rating } from '../domain/fsrs/fsrs-state';
import type { Exercise } from '../domain/knowledge/subject';
import type { CardProgress } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import { Alert } from './Alert';
import type { ReviewStep } from './app-state';
import { promptText } from './exercise-text';
import { SingleKeyHint, useSingleKeyShortcut } from './KeyHint';
import { Paragraphs } from './Paragraphs';
import { RatingButtons } from './RatingButtons';
import { Solution } from './Solution';
import { SourcePlace } from './SourcePlace';

interface ReviewCardProps {
  readonly locale: Locale;
  readonly card: Card;
  readonly position: number;
  readonly total: number;
  readonly step: ReviewStep;
  readonly progress: CardProgress | null;
  readonly now: number;
  readonly message: string | null;
  readonly onReveal: () => void;
  readonly onRate: (rating: Rating) => void;
}

export function ReviewCard(props: ReviewCardProps) {
  const { locale, card, position, total, step, progress, now, message, onReveal, onRate } = props;
  const singleKey = useSingleKeyShortcut();
  const isOpen = step !== 'front';
  const front = useRef<HTMLHeadingElement>(null);
  const back = useRef<HTMLElement>(null);
  const shown = useRef(`${card.id} ${isOpen}`);

  useEffect(() => {
    const next = `${card.id} ${isOpen}`;
    const isFocusLost = document.activeElement === document.body;
    if (shown.current === next && !isFocusLost) return;
    shown.current = next;
    (isOpen ? back : front).current?.focus();
  }, [card.id, isOpen]);

  return (
    <div className="review">
      <div className="review-progress">
        <p>{translate(locale, 'review.progress', { position, total })}</p>
        <div className="review-track" aria-hidden="true">
          <div style={{ width: `${((position - 1) / total) * 100}%` }} />
        </div>
      </div>
      <article className="review-card" data-card-id={card.id}>
        <p className="eyebrow">{translate(locale, `review.${card.kind}Prompt`)}</p>
        <Front locale={locale} card={card} progress={progress} titleRef={front} />
        {isOpen && (
          <section
            ref={back}
            tabIndex={-1}
            className="review-answer"
            aria-label={translate(locale, 'review.answer')}
          >
            <Back locale={locale} card={card} progress={progress} />
          </section>
        )}
      </article>
      {step === 'failed' && <Alert>{translate(locale, 'rating.saveFailed')}</Alert>}
      {isOpen ? (
        <section className="question">
          <h2>{translate(locale, 'review.question')}</h2>
          <p className="hint">{translate(locale, 'rating.hint')}</p>
          <RatingButtons
            locale={locale}
            label={translate(locale, 'review.question')}
            progress={progress}
            now={now}
            isSaving={step === 'saving'}
            onRate={onRate}
          />
        </section>
      ) : (
        <div className="actions">
          <button
            type="button"
            className="primary"
            data-action="reveal"
            aria-keyshortcuts={singleKey('Space')}
            onClick={onReveal}
          >
            {translate(locale, 'review.reveal')}{' '}
            <SingleKeyHint>{translate(locale, 'key.space')}</SingleKeyHint>
          </button>
          {message !== null && <p className="hint">{message}</p>}
        </div>
      )}
    </div>
  );
}

interface BackProps {
  readonly locale: Locale;
  readonly card: Card;
  readonly progress: CardProgress | null;
}

interface FrontProps extends BackProps {
  readonly titleRef: React.RefObject<HTMLHeadingElement | null>;
}

function Front({ locale, card, progress, titleRef }: FrontProps) {
  const heading = (text: string): ReactNode => (
    <h2 ref={titleRef} tabIndex={-1} className="review-front">
      {text}
    </h2>
  );
  switch (card.kind) {
    case 'flashcard':
      return heading(card.flashcard.question[locale]);
    case 'topic':
      return heading(card.topic.title[locale]);
    case 'term':
      return heading(card.term.term[locale]);
    case 'exercise': {
      const task = reviewTask(card.exercise, progress);
      return (
        <>
          {heading(card.exercise.title[locale])}
          {task === null ? (
            <Alert>{translate(locale, 'exercise.unsolvable')}</Alert>
          ) : (
            <p data-prompt>{promptText(task, locale)}</p>
          )}
        </>
      );
    }
    case 'node':
      return (
        <>
          {heading(card.parent.label[locale])}
          <ul className="siblings">
            {card.siblings.map(({ id, label }) =>
              id === card.node.id ? (
                <li key={id} className="blank">
                  <span aria-hidden="true">?</span>
                  <span className="visually-hidden">{translate(locale, 'review.blank')}</span>
                </li>
              ) : (
                <li key={id}>{label[locale]}</li>
              ),
            )}
          </ul>
        </>
      );
  }
}

/** Every review of an exercise has other numbers, and always the same ones for that review. */
function reviewTask(exercise: Exercise, progress: CardProgress | null): Task | null {
  return drawTask(exercise, (progress?.reviewCount ?? 0) + 1);
}

function Back({ locale, card, progress }: BackProps) {
  switch (card.kind) {
    case 'flashcard':
      return (
        <div className="reading">
          <Paragraphs text={card.flashcard.answer[locale]} />
        </div>
      );
    case 'topic':
      return (
        <div className="reading">
          <Paragraphs text={card.topic.summary[locale]} />
          <SourcePlace locale={locale} topic={card.topic} />
        </div>
      );
    case 'node':
      return <p className="reading">{card.node.label[locale]}</p>;
    case 'term':
      return <p className="reading">{card.term.definition[locale]}</p>;
    case 'exercise': {
      const task = reviewTask(card.exercise, progress);
      return task && <Solution locale={locale} task={task} />;
    }
  }
}

interface ReviewDoneProps {
  readonly locale: Locale;
  readonly done: number;
  readonly hasMore: boolean;
  readonly nextDue: string | null;
  readonly onMore: () => void;
  readonly onMap: () => void;
}

export function ReviewDone({ locale, done, hasMore, nextDue, onMore, onMap }: ReviewDoneProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (done > 0) heading.current?.focus();
  }, [done]);

  return (
    <section className="recall" data-review-done={done}>
      <h2 ref={heading} tabIndex={-1}>
        {translate(locale, done > 0 ? 'review.doneTitle' : 'review.emptyTitle')}
      </h2>
      {done > 0 && (
        <p className="reading">{translate(locale, 'review.doneText', { count: done })}</p>
      )}
      {!hasMore && nextDue !== null && (
        <p className="reading">{translate(locale, 'review.nextDue', { when: nextDue })}</p>
      )}
      <div className="actions">
        {hasMore && (
          <button type="button" className="primary" data-action="more-cards" onClick={onMore}>
            {translate(locale, 'review.more')}
          </button>
        )}
        <button type="button" data-action="open-map" onClick={onMap}>
          {translate(locale, 'review.openMap')}
        </button>
      </div>
    </section>
  );
}
