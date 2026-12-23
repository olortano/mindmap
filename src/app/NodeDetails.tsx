import { dueAt } from '../domain/fsrs/fsrs-state';
import type { Outline } from '../domain/knowledge/outline';
import type { LocalizedText, MindMapNode, Topic } from '../domain/knowledge/subject';
import type { CardProgress, KnowledgeState } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import type { MapState } from './map-state';
import { NodePath } from './NodePath';
import { Paragraphs } from './Paragraphs';
import { SourcePlace } from './SourcePlace';
import { StateBadge } from './StateBadge';
import { formatWhen } from './when';

interface NodeDetailsProps {
  readonly locale: Locale;
  readonly outline: Outline;
  readonly map: MapState;
  readonly node: MindMapNode;
  readonly topic: Topic | null;
  readonly summary: LocalizedText | null;
  readonly state: KnowledgeState;
  readonly progress: CardProgress | null;
  readonly now: number;
  /** What to leave free at the end, in pixels. */
  readonly clearance: number;
  readonly onReadTopic: (topic: Topic) => void;
}

export function NodeDetails(props: NodeDetailsProps) {
  const { locale, outline, map, node, topic, summary, state, progress, now } = props;
  const { clearance, onReadTopic } = props;
  return (
    <section
      className="details"
      aria-label={translate(locale, 'details.label')}
      style={{ marginInlineEnd: clearance }}
    >
      {/* A new element for each node, or a long note would leave the next one scrolled down. */}
      <div key={node.id} className="details-text">
        <NodePath locale={locale} outline={outline} map={map} />
        <h2>{node.label[locale]}</h2>
        <SourcePlace locale={locale} topic={topic} />
        {summary && <Paragraphs text={summary[locale]} />}
      </div>
      <div className="details-footer">
        <StateBadge locale={locale} state={state} />
        {progress && <span className="due">{dueText(locale, dueAt(progress.fsrs), now)}</span>}
        {topic && (
          <button type="button" data-action="read-topic" onClick={() => onReadTopic(topic)}>
            {translate(locale, 'details.readTopic')}
          </button>
        )}
      </div>
    </section>
  );
}

function dueText(locale: Locale, due: number, now: number): string {
  return due <= now
    ? translate(locale, 'due.now')
    : translate(locale, 'due.later', { when: formatWhen(locale, due, now) });
}
