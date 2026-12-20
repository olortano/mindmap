import { useEffect, useLayoutEffect, useRef } from 'react';
import type { Outline } from '../domain/knowledge/outline';
import type { KnowledgeState } from '../domain/progress/card-progress';
import { type Locale, translate } from '../i18n/translate';
import { CoveredLabel } from './MindMap';
import { isCovered, type MapAction, type MapState } from './map-state';
import { StateGlyph } from './StateBadge';

const INDENT = 16;

interface OutlineTreeProps {
  readonly locale: Locale;
  readonly outline: Outline;
  readonly map: MapState;
  readonly states: ReadonlyMap<string, KnowledgeState>;
  readonly onMap: (action: MapAction) => void;
}

export function OutlineTree({ locale, outline, map, states, onMap }: OutlineTreeProps) {
  const tree = useRef<HTMLDivElement>(null);
  const { selectedId } = map;
  useLayoutEffect(() => {
    const item = tree.current?.querySelector<HTMLElement>(`[data-node-id="${selectedId}"]`);
    if (tree.current?.contains(document.activeElement)) item?.focus();
    else item?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);

  // Switching a mode can remove the focused control together with the Cover panel or the drawing.
  const mode = `${map.cover !== null} ${map.focusId}`;
  const shownMode = useRef(mode);
  useEffect(() => {
    if (shownMode.current === mode) return;
    shownMode.current = mode;
    if (document.activeElement !== document.body) return;
    tree.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }, [mode]);

  const siblings = new Map(outline.map(({ node, childIds }) => [node.id, childIds]));
  return (
    <div ref={tree} role="tree" className="outline" aria-label={translate(locale, 'outline.label')}>
      {outline.map(({ node, parentId, depth }) => {
        const state = states.get(node.id) ?? 'untouched';
        const covered = isCovered(map, outline, node.id);
        const group = (parentId === null ? undefined : siblings.get(parentId)) ?? [node.id];
        const isSelected = node.id === selectedId;
        const activate = () => onMap({ type: 'activate', nodeId: node.id });
        return (
          <div
            key={node.id}
            role="treeitem"
            className="outline-item"
            data-node-id={node.id}
            data-depth={depth}
            data-covered={covered ? '' : undefined}
            aria-level={depth + 1}
            aria-posinset={group.indexOf(node.id) + 1}
            aria-setsize={group.length}
            aria-selected={isSelected}
            tabIndex={isSelected ? 0 : -1}
            style={{ paddingInlineStart: 12 + depth * INDENT }}
            onClick={activate}
            onKeyDown={(event) => {
              if (event.key === 'Enter') activate();
            }}
          >
            <span className="outline-state" data-knowledge-state={state}>
              <StateGlyph state={state} />
            </span>
            <span>{covered ? <CoveredLabel locale={locale} /> : node.label[locale]}</span>
            <span className="visually-hidden">{translate(locale, `knowledge.${state}`)}</span>
          </div>
        );
      })}
    </div>
  );
}
