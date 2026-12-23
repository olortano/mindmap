import { type RefObject, useEffect, useRef } from 'react';
import type { Rating } from '../domain/fsrs/fsrs-state';
import type { Subject, Topic } from '../domain/knowledge/subject';
import type { CardProgress } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import { Alert } from './Alert';
import type { StudyStep } from './app-state';
import { SingleKeyHint, useSingleKeyShortcut } from './KeyHint';
import { Paragraphs } from './Paragraphs';
import { RatingButtons } from './RatingButtons';
import { SourcePlace } from './SourcePlace';

interface StudyScreenProps {
  readonly locale: Locale;
  readonly subject: Subject;
  readonly topic: Topic;
  readonly titleRef: RefObject<HTMLHeadingElement | null>;
  readonly step: StudyStep;
  readonly progress: CardProgress | null;
  readonly now: number;
  readonly onReveal: () => void;
  readonly onRate: (rating: Rating) => void;
}

export function StudyScreen(props: StudyScreenProps) {
  const { locale, subject, topic, titleRef, step, progress, now, onReveal, onRate } = props;
  const singleKey = useSingleKeyShortcut();
  const isOpen = step !== 'recall';
  const explanation = useRef<HTMLHeadingElement>(null);
  const wasOpen = useRef(isOpen);

  // The button that opened the explanation is gone, so focus moves to what it opened.
  useEffect(() => {
    if (isOpen && !wasOpen.current) explanation.current?.focus();
    wasOpen.current = isOpen;
  }, [isOpen]);

  const title = (
    <h2 ref={titleRef} tabIndex={-1} className="topic-title">
      {topic.title[locale]}
    </h2>
  );
  if (!isOpen) {
    return (
      <section className="recall">
        {title}
        <h3>{translate(locale, 'study.recallTitle')}</h3>
        <p className="reading">{translate(locale, 'study.recallText')}</p>
        <button
          type="button"
          className="primary"
          data-action="reveal"
          aria-keyshortcuts={singleKey('Space')}
          onClick={onReveal}
        >
          {translate(locale, 'study.reveal')}{' '}
          <SingleKeyHint>{translate(locale, 'key.space')}</SingleKeyHint>
        </button>
      </section>
    );
  }

  // A map of the student's files has one note for each node, and not a summary of it as well.
  const isOneText = topic.place !== undefined;
  const terms = subject.glossary.filter(({ id }) => topic.glossaryIds.includes(id));
  const question = translate(
    locale,
    progress === null ? 'study.firstQuestion' : 'study.recallQuestion',
  );
  return (
    <>
      {title}
      {!isOneText && <p className="lead">{topic.summary[locale]}</p>}
      <section className="reading">
        <h2 ref={explanation} tabIndex={-1}>
          {translate(locale, 'study.explanation')}
        </h2>
        <Paragraphs text={topic.body[locale]} />
        <SourcePlace locale={locale} topic={topic} />
      </section>
      {terms.length > 0 && (
        <section className="key-terms">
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
      <section className="question">
        <h2>{question}</h2>
        <p className="hint">{translate(locale, 'rating.hint')}</p>
        {step === 'failed' && <Alert>{translate(locale, 'rating.saveFailed')}</Alert>}
        <RatingButtons
          locale={locale}
          label={question}
          progress={progress}
          now={now}
          isSaving={step === 'saving'}
          onRate={onRate}
        />
      </section>
    </>
  );
}
