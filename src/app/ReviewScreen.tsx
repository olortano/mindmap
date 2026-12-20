import { type ReactNode, useEffect, useRef } from 'react';
import type { Card } from '../domain/cards/cards';
import type { Rating } from '../domain/fsrs/fsrs-state';
import type { CardProgress } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import { Alert } from './Alert';
import type { ReviewStep } from './app-state';
import { SingleKeyHint, useSingleKeyShortcut } from './KeyHint';
import { RatingButtons } from './RatingButtons';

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
        <Front locale={locale} card={card} titleRef={front} />
        {isOpen && (
          <section
            ref={back}
            tabIndex={-1}
            className="review-answer"
            aria-label={translate(locale, 'review.answer')}
          >
            <p className="reading">{answerOf(card, locale)}</p>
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

interface FrontProps {
  readonly locale: Locale;
  readonly card: Card;
  readonly titleRef: React.RefObject<HTMLHeadingElement | null>;
}

function Front({ locale, card, titleRef }: FrontProps) {
  const heading = (text: string): ReactNode => (
    <h2 ref={titleRef} tabIndex={-1} className="review-front">
      {text}
    </h2>
  );
  switch (card.kind) {
    case 'topic':
      return heading(card.topic.title[locale]);
    case 'term':
      return heading(card.term.term[locale]);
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

function answerOf(card: Card, locale: Locale): string {
  switch (card.kind) {
    case 'topic':
      return card.topic.summary[locale];
    case 'node':
      return card.node.label[locale];
    case 'term':
      return card.term.definition[locale];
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
