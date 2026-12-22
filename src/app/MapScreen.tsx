import { type KeyboardEvent, type RefObject, useMemo } from 'react';
import { cardIdOfNode, nodeStates } from '../domain/cards/cards';
import type { Rating } from '../domain/fsrs/fsrs-state';
import { focusTarget, outlineOf } from '../domain/knowledge/outline';
import { type SearchHit, searchSubject } from '../domain/knowledge/search';
import type { Topic } from '../domain/knowledge/subject';
import type { ProgressByCard } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import type { Learning } from './app-state';
import { CoverPanel } from './CoverPanel';
import { Icon } from './Icon';
import { KeyHint, SingleKeyHint, useSingleKeyShortcut } from './KeyHint';
import { MindMap } from './MindMap';
import { itemOf, type MapAction, pathTo, visibleOutline } from './map-state';
import { NodeDetails } from './NodeDetails';
import { OutlineTree } from './OutlineTree';
import { SearchHits } from './SearchHits';

interface MapScreenProps {
  readonly locale: Locale;
  readonly learning: Learning;
  readonly progress: ProgressByCard;
  readonly now: number;
  readonly message: string | null;
  readonly isFull: boolean;
  /** For the title, which is here only when the map takes the whole window. */
  readonly titleRef: RefObject<HTMLHeadingElement | null>;
  /** What the panel under the map leaves free at its end, in pixels. */
  readonly clearance: number;
  readonly onFullScreen: () => void;
  readonly onMap: (action: MapAction) => void;
  readonly onRate: (rating: Rating) => void;
  readonly onReadTopic: (topic: Topic) => void;
  readonly onShowTerm: (termId: string) => void;
}

export function MapScreen(props: MapScreenProps) {
  const { locale, learning, progress, now, message, isFull, titleRef, clearance } = props;
  const { onFullScreen, onMap, onRate, onReadTopic, onShowTerm } = props;
  const singleKey = useSingleKeyShortcut();
  const { subject, map } = learning;
  const { focusId, cover, query } = map;
  const outline = useMemo(() => outlineOf(subject), [subject]);
  const visible = useMemo(() => visibleOutline(outline, { focusId }), [outline, focusId]);
  const states = nodeStates(outline, progress);
  const hits = searchSubject(subject, query, locale);

  const node = itemOf(outline, map.selectedId)?.node;
  if (node === undefined) return null;
  const topic = subject.topics.find(({ id }) => id === node.topicId) ?? null;
  const selectedProgress = progress.get(cardIdOfNode(node) ?? '') ?? null;
  const canFocus = focusId !== null || focusTarget(outline, node.id) !== null;

  function choose(hit: SearchHit) {
    if (hit.kind === 'term') onShowTerm(hit.term.id);
    else onMap({ type: 'select', nodeId: hit.node.id });
  }

  function onSearchKey(event: KeyboardEvent) {
    const [best] = hits;
    if (event.key === 'Escape') onMap({ type: 'search', query: '' });
    else if (event.key === 'Enter' && best !== undefined) choose(best);
  }

  const drawer = map.isOutlineOpen && (
    <section
      id="outline-pane"
      className="outline-pane"
      aria-label={translate(locale, 'outline.label')}
    >
      {cover === null && (
        <label className="search">
          <span className="visually-hidden">{translate(locale, 'search.label')}</span>
          <input
            type="search"
            className="text-field"
            data-action="search"
            placeholder={translate(locale, 'search.label')}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => onMap({ type: 'search', query: event.currentTarget.value })}
            onKeyDown={onSearchKey}
          />
        </label>
      )}
      {query.trim() === '' ? (
        <OutlineTree locale={locale} outline={visible} map={map} states={states} onMap={onMap} />
      ) : (
        <SearchHits
          locale={locale}
          hits={hits}
          selectedId={map.selectedId}
          parentLabel={(id) => pathTo(outline, id).at(-1)?.node.label[locale] ?? null}
          onChoose={choose}
        />
      )}
    </section>
  );

  const tools = (
    <>
      {isFull && (
        <h1 ref={titleRef} tabIndex={-1} className="map-title">
          {translate(locale, 'map.fullTitle', { subject: subject.title[locale] })}
        </h1>
      )}
      <button
        type="button"
        data-action="outline"
        aria-label={translate(locale, 'outline.label')}
        aria-expanded={map.isOutlineOpen}
        aria-controls={map.isOutlineOpen ? 'outline-pane' : undefined}
        onClick={() => onMap({ type: 'toggle-outline' })}
      >
        <Icon name="outline" />
        <span className="tool-text">{translate(locale, 'outline.label')}</span>
      </button>
      <button
        type="button"
        data-action="focus"
        aria-pressed={focusId !== null}
        aria-disabled={!canFocus}
        aria-keyshortcuts={singleKey('F')}
        onClick={() => onMap({ type: 'toggle-focus' })}
      >
        {translate(locale, focusId === null ? 'focus.branch' : 'focus.all')}{' '}
        <SingleKeyHint>F</SingleKeyHint>
      </button>
      <button
        type="button"
        data-action="cover"
        aria-pressed={cover !== null}
        aria-keyshortcuts={singleKey('Z')}
        onClick={() => onMap({ type: 'toggle-cover' })}
      >
        {translate(locale, 'cover.toggle')} <SingleKeyHint>Z</SingleKeyHint>
      </button>
    </>
  );

  const fullScreenName = translate(locale, isFull ? 'fullScreen.leave' : 'fullScreen.enter');
  const endTools = (
    <button
      type="button"
      data-action="full-screen"
      aria-label={fullScreenName}
      aria-pressed={isFull}
      aria-keyshortcuts={isFull ? 'Escape' : undefined}
      onClick={onFullScreen}
    >
      <Icon name={isFull ? 'shrink' : 'enlarge'} />
      <span className="tool-text">
        {fullScreenName} {isFull && <KeyHint>Esc</KeyHint>}
      </span>
    </button>
  );

  return (
    <section className="map-surface" aria-label={translate(locale, 'nav.map')}>
      <MindMap
        locale={locale}
        outline={visible}
        map={map}
        states={states}
        onMap={onMap}
        tools={tools}
        endTools={endTools}
        drawer={drawer}
      />
      {cover === null ? (
        <NodeDetails
          locale={locale}
          outline={outline}
          map={map}
          node={node}
          topic={topic}
          summary={topic?.summary ?? (node.parentId === null ? subject.description : null)}
          state={states.get(node.id) ?? 'untouched'}
          progress={selectedProgress}
          now={now}
          clearance={clearance}
          onReadTopic={onReadTopic}
        />
      ) : (
        <CoverPanel
          locale={locale}
          outline={visible}
          map={map}
          step={cover.step}
          node={node}
          topic={topic}
          progress={selectedProgress}
          now={now}
          clearance={clearance}
          message={message}
          onReveal={() => onMap({ type: 'reveal' })}
          onRate={onRate}
          onLeave={() => onMap({ type: 'leave' })}
        />
      )}
    </section>
  );
}
