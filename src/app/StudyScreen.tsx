import { useEffect, useRef } from 'react';
import { dueAt, RATINGS, type Rating, reviewCard } from '../domain/fsrs/fsrs-state';
import type { Subject, Topic } from '../domain/knowledge/subject';
import type { TopicProgress } from '../domain/progress/topic-progress';
import { type Locale, translate } from '../i18n/translate';
import type { StudyStep } from './app-state';
import { ariaModShortcut, IS_MAC, modHint } from './shortcuts';
import { formatWhen } from './when';

interface StudyScreenProps {
  readonly locale: Locale;
  readonly subject: Subject;
  readonly topic: Topic;
  readonly step: StudyStep;
  readonly progress: TopicProgress | null;
  readonly now: number;
  readonly onReveal: () => void;
  readonly onRate: (rating: Rating) => void;
}

export function StudyScreen(props: StudyScreenProps) {
  const { locale, subject, topic, step, progress, now, onReveal, onRate } = props;
  const isOpen = step !== 'recall';
  const explanation = useRef<HTMLHeadingElement>(null);
  const wasOpen = useRef(isOpen);

  // The button that opened the explanation is gone, so focus moves to what it opened.
  useEffect(() => {
    if (isOpen && !wasOpen.current) explanation.current?.focus();
    wasOpen.current = isOpen;
  }, [isOpen]);

  if (!isOpen) {
    return (
      <section className="recall">
        <h2>{translate(locale, 'study.recallTitle')}</h2>
        <p className="reading">{translate(locale, 'study.recallText')}</p>
        <button type="button" className="primary" data-action="reveal" onClick={onReveal}>
          {translate(locale, 'study.reveal')}
        </button>
      </section>
    );
  }

  const terms = subject.glossary.filter(({ id }) => topic.glossaryIds.includes(id));
  return (
    <>
      <p className="lead">{topic.summary[locale]}</p>
      <section className="reading">
        <h2 ref={explanation} tabIndex={-1}>
          {translate(locale, 'study.explanation')}
        </h2>
        {paragraphs(topic.body[locale]).map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </section>
      {terms.length > 0 && (
        <section className="glossary">
          <h2>{translate(locale, 'study.glossary')}</h2>
          <dl>
            {terms.map(({ id, term, definition }) => (
              <div key={id}>
                <dt>{term[locale]}</dt>
                <dd>{definition[locale]}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <section className="rating">
        <h2 id="rating-question">
          {translate(locale, progress === null ? 'study.firstQuestion' : 'study.recallQuestion')}
        </h2>
        <p className="hint">{translate(locale, 'study.questionHint')}</p>
        <fieldset aria-labelledby="rating-question" aria-busy={step === 'saving'}>
          {RATINGS.map((rating, index) => (
            <button
              key={rating}
              type="button"
              className="rating-option"
              data-rating={rating}
              aria-disabled={step === 'saving'}
              aria-keyshortcuts={ariaModShortcut(String(index + 1))}
              onClick={() => onRate(rating)}
            >
              <span className="rating-name">
                {translate(locale, `rating.${rating}`)}
                <kbd>{modHint(String(index + 1), IS_MAC)}</kbd>
              </span>
              <span className="rating-when">
                {translate(locale, 'study.returns', {
                  when: formatWhen(
                    locale,
                    dueAt(reviewCard(progress?.fsrs ?? null, rating, now)),
                    now,
                  ),
                })}
              </span>
            </button>
          ))}
        </fieldset>
        <p role="status">{step === 'saving' && translate(locale, 'study.saving')}</p>
        <p role="alert" className="notice">
          {step === 'failed' && translate(locale, 'study.saveFailed')}
        </p>
      </section>
    </>
  );
}

function paragraphs(text: string): string[] {
  return text.split(/\n\s*\n/).filter((paragraph) => paragraph.trim() !== '');
}
