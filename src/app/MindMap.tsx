import { memo, type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import type { Outline } from '../domain/knowledge/outline';
import type { KnowledgeState } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import type { MapLayout } from '../layout/mind-map-layout';
import { Alert } from './Alert';
import { useCamera } from './camera';
import { useMapLayout } from './map-layout';
import { isCovered, type MapAction, type MapState } from './map-state';
import { StateGlyph } from './StateBadge';
import { MAX_SCALE, MIN_SCALE } from './viewport';

interface MindMapProps {
  readonly locale: Locale;
  readonly outline: Outline;
  readonly map: MapState;
  readonly states: ReadonlyMap<string, KnowledgeState>;
  readonly onMap: (action: MapAction) => void;
  /** The toolbar has one part before the zoom and one after it. */
  readonly tools: ReactNode;
  readonly endTools: ReactNode;
  /** The outline beside the drawing, or null while it is closed. */
  readonly drawer: ReactNode;
}

export function MindMap(props: MindMapProps) {
  const { locale, outline, map, states, onMap, tools, endTools, drawer } = props;
  const layout = useMapLayout(outline, locale);
  const drawn = typeof layout === 'string' ? null : layout;
  const canvas = useRef<HTMLElement>(null);
  const { view, isSmooth, zoomIn, zoomOut, zoomToFit } = useCamera(canvas, drawn, map.selectedId);

  // Switching a mode can remove the focused control together with the Cover panel or the drawing.
  // The focus goes to the outline, or to the map once that is drawn again.
  const mode = `${map.cover !== null} ${map.focusId}`;
  const shownMode = useRef(mode);
  const { selectedId, isOutlineOpen } = map;
  useEffect(() => {
    if (shownMode.current === mode) return;
    if (document.activeElement !== document.body) {
      shownMode.current = mode;
      return;
    }
    const target = canvas.current?.parentElement?.querySelector<HTMLElement>(
      isOutlineOpen ? '[role="treeitem"][aria-selected="true"]' : `[data-map-node="${selectedId}"]`,
    );
    if (target == null) return;
    shownMode.current = mode;
    target.focus({ preventScroll: true });
  });

  return (
    <>
      <div className="map-toolbar">
        {tools}
        <fieldset className="zoom">
          <legend className="visually-hidden">{translate(locale, 'zoom.label')}</legend>
          <button
            type="button"
            className="icon-button"
            data-action="zoom-out"
            aria-label={translate(locale, 'zoom.out')}
            aria-disabled={view.scale <= MIN_SCALE}
            onClick={zoomOut}
          >
            −
          </button>
          <span className="zoom-level">{Math.round(view.scale * 100)}%</span>
          <button
            type="button"
            className="icon-button"
            data-action="zoom-in"
            aria-label={translate(locale, 'zoom.in')}
            aria-disabled={view.scale >= MAX_SCALE}
            onClick={zoomIn}
          >
            +
          </button>
          <button type="button" data-action="zoom-fit" onClick={zoomToFit}>
            {translate(locale, 'zoom.fit')}
          </button>
        </fieldset>
        {endTools}
      </div>
      {drawer}
      <section
        ref={canvas}
        className="canvas"
        data-canvas=""
        data-layout={typeof layout === 'string' ? layout : 'ready'}
        aria-label={translate(locale, 'map.label')}
      >
        {layout === 'waiting' && (
          <p role="status" className="canvas-message canvas-waiting">
            {translate(locale, 'map.drawing')}
          </p>
        )}
        {layout === 'failed' && (
          <div className="canvas-message">
            <Alert>{translate(locale, 'map.drawingFailed')}</Alert>
          </div>
        )}
        {drawn && (
          <div
            className={isSmooth ? 'map-drawing is-smooth' : 'map-drawing'}
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
          >
            <Drawing
              locale={locale}
              layout={drawn}
              outline={outline}
              map={map}
              states={states}
              onMap={onMap}
            />
          </div>
        )}
      </section>
    </>
  );
}

interface DrawingProps extends Omit<MindMapProps, 'tools' | 'endTools' | 'drawer'> {
  readonly layout: MapLayout;
}

const Drawing = memo(({ locale, layout, outline, map, states, onMap }: DrawingProps) => {
  const nodes = useRef<HTMLDivElement>(null);
  const { selectedId } = map;
  useLayoutEffect(() => {
    if (!nodes.current?.contains(document.activeElement)) return;
    nodes.current
      .querySelector<HTMLElement>(`[data-map-node="${selectedId}"]`)
      ?.focus({ preventScroll: true });
  }, [selectedId]);

  const boxes = new Map(layout.nodes.map((box) => [box.id, box]));
  return (
    <>
      <svg aria-hidden="true" className="edges" width={layout.width} height={layout.height}>
        {layout.edges.map(({ id, points }) => (
          <polyline key={id} points={points.map(({ x, y }) => `${x},${y}`).join(' ')} />
        ))}
      </svg>
      <div ref={nodes}>
        {outline.map(({ node }) => {
          const box = boxes.get(node.id);
          const state = states.get(node.id) ?? 'untouched';
          const covered = isCovered(map, outline, node.id);
          return (
            <button
              key={node.id}
              type="button"
              tabIndex={node.id === selectedId ? 0 : -1}
              className="map-node"
              data-map-node={node.id}
              data-knowledge-state={state}
              data-covered={covered ? '' : undefined}
              aria-current={node.id === selectedId ? 'true' : undefined}
              style={{ left: box?.x, top: box?.y, width: box?.width, height: box?.height }}
              onClick={(event) => {
                // WebKit does not focus a clicked button, and the arrow keys start from here.
                event.currentTarget.focus({ preventScroll: true });
                onMap({ type: 'activate', nodeId: node.id });
              }}
            >
              <span className="map-node-label">
                {covered ? <CoveredLabel locale={locale} /> : node.label[locale]}
              </span>
              <span className="map-node-state">
                <StateGlyph state={state} /> {translate(locale, `knowledge.${state}`)}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
});

export function CoveredLabel({ locale }: { readonly locale: Locale }) {
  return (
    <>
      <span aria-hidden="true">?</span> {translate(locale, 'cover.covered')}
    </>
  );
}
