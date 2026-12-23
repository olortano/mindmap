import { type FocusEvent, useEffect, useRef } from 'react';
import type { Rating } from '../domain/fsrs/fsrs-state';
import type { Outline } from '../domain/knowledge/outline';
import type { MindMapNode, Topic } from '../domain/knowledge/subject';
import type { CardProgress } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import { Alert } from './Alert';
import { KeyHint, SingleKeyHint, useSingleKeyShortcut } from './KeyHint';
import { type CoverStep, coverPosition, isCovered, type MapState } from './map-state';
import { NodePath } from './NodePath';
import { Paragraphs } from './Paragraphs';
import { RatingButtons } from './RatingButtons';
import { SourcePlace } from './SourcePlace';

interface CoverPanelProps {
  readonly locale: Locale;
  readonly outline: Outline;
  readonly map: MapState;
  readonly step: CoverStep;
  readonly node: MindMapNode;
  readonly topic: Topic | null;
  readonly progress: CardProgress | null;
  readonly now: number;
  /** What to leave free at the end, in pixels. */
  readonly clearance: number;
  readonly message: string | null;
  readonly onReveal: () => void;
  readonly onRate: (rating: Rating) => void;
  readonly onLeave: () => void;
}

export function CoverPanel(props: CoverPanelProps) {
  const { locale, outline, map, step, node, topic, progress, now } = props;
  const { clearance, message, onReveal, onRate, onLeave } = props;
  const singleKey = useSingleKeyShortcut();
  const covered = isCovered(map, outline, node.id);
  const isRated = map.cover?.rated.has(node.id) ?? false;
  const position = coverPosition(outline, node.id);
  const view = step === 'done' ? 'done' : covered ? 'covered' : 'open';

  const panel = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const hadFocus = useRef(false);
  useEffect(() => {
    if (!hadFocus.current || panel.current?.contains(document.activeElement)) return;
    heading.current?.focus();
  }, [view, node.id]);
  const onBlur = ({ relatedTarget, currentTarget }: FocusEvent) => {
    hadFocus.current = currentTarget.contains(relatedTarget);
  };

  const place = (
    <div className="details-place">
      <NodePath locale={locale} outline={outline} map={map} />
      {/* Only for the eye: a screen reader hears the pressed "Cover" button instead. */}
      <p className="eyebrow leave-hint" data-leave-hint aria-hidden="true">
        {translate(locale, 'cover.leave')} <KeyHint>Esc</KeyHint>
      </p>
    </div>
  );

  return (
    <section
      ref={panel}
      className="details"
      aria-label={translate(locale, 'details.label')}
      style={{ marginInlineEnd: clearance }}
      onFocus={() => {
        hadFocus.current = true;
      }}
      onBlur={onBlur}
    >
      {view === 'done' && (
        <>
          <div className="details-text">
            <h2 ref={heading} tabIndex={-1}>
              {translate(locale, 'cover.doneTitle')}
            </h2>
            <p>{translate(locale, 'cover.doneText')}</p>
            {message !== null && <p className="hint">{message}</p>}
          </div>
          <div className="details-footer">
            <button
              type="button"
              className="primary"
              data-action="leave-cover"
              aria-keyshortcuts="Escape"
              onClick={onLeave}
            >
              {translate(locale, 'cover.leave')} <KeyHint>Esc</KeyHint>
            </button>
          </div>
        </>
      )}
      {view === 'covered' && (
        <>
          <div className="details-text">
            {place}
            <h2 ref={heading} tabIndex={-1}>
              {translate(locale, 'cover.position', { ...position })}
            </h2>
            <p>{translate(locale, 'cover.prompt')}</p>
          </div>
          <div className="details-footer">
            <button
              type="button"
              className="primary"
              data-action="reveal"
              aria-keyshortcuts={singleKey('Space')}
              onClick={onReveal}
            >
              {translate(locale, 'cover.reveal')}{' '}
              <SingleKeyHint>{translate(locale, 'key.space')}</SingleKeyHint>
            </button>
            {message !== null && <span className="due">{message}</span>}
          </div>
        </>
      )}
      {view === 'open' && (
        <>
          <div key={node.id} className="details-text">
            {place}
            <h2 ref={heading} tabIndex={-1}>
              {node.label[locale]}
            </h2>
            {position === null && <p>{translate(locale, 'cover.rootHint')}</p>}
            <SourcePlace locale={locale} topic={topic} />
            {topic && <Paragraphs text={topic.summary[locale]} />}
          </div>
          {step === 'failed' && <Alert>{translate(locale, 'rating.saveFailed')}</Alert>}
          {isRated && <p className="details-footer">{translate(locale, 'cover.rated')}</p>}
          {position !== null && !isRated && (
            <RatingButtons
              locale={locale}
              label={translate(locale, 'review.question')}
              progress={progress}
              now={now}
              isSaving={step === 'saving'}
              onRate={onRate}
            />
          )}
        </>
      )}
    </section>
  );
}
