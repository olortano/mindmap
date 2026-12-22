import {
  branchOf,
  focusTarget,
  type Outline,
  type OutlineItem,
  type Step,
  stepFrom,
} from '../domain/knowledge/outline';

export type CoverStep = 'idle' | 'saving' | 'failed' | 'done';

interface Cover {
  readonly open: ReadonlySet<string>;
  readonly rated: ReadonlySet<string>;
  readonly step: CoverStep;
}

export interface MapState {
  readonly selectedId: string;
  readonly focusId: string | null;
  readonly query: string;
  readonly cover: Cover | null;
  readonly isOutlineOpen: boolean;
}

export type MapAction =
  | { readonly type: 'select'; readonly nodeId: string }
  | { readonly type: 'activate'; readonly nodeId: string }
  | { readonly type: 'step'; readonly step: Step }
  | { readonly type: 'reveal' }
  | { readonly type: 'toggle-focus' }
  | { readonly type: 'toggle-cover' }
  | { readonly type: 'toggle-outline' }
  | { readonly type: 'leave' }
  | { readonly type: 'search'; readonly query: string };

export function startMap(outline: Outline): MapState {
  return {
    selectedId: rootIdOf(outline),
    focusId: null,
    query: '',
    cover: null,
    isOutlineOpen: false,
  };
}

export function updateMap(map: MapState, action: MapAction, outline: Outline): MapState {
  if (map.cover?.step === 'saving') return map;
  const visible = visibleOutline(outline, map);
  switch (action.type) {
    case 'select':
      return select(map, action.nodeId, outline);
    case 'activate':
      return reveal(select(map, action.nodeId, outline), outline);
    case 'step':
      return select(map, stepFrom(visible, map.selectedId, action.step), outline);
    case 'reveal':
      return reveal(map, outline);
    case 'toggle-focus': {
      const focusId = map.focusId === null ? focusTarget(outline, map.selectedId) : null;
      return focusId === map.focusId ? map : withFocus(map, focusId, outline);
    }
    case 'toggle-cover': {
      if (map.cover !== null) return { ...map, cover: null };
      const cover: Cover = { open: new Set(), rated: new Set(), step: 'idle' };
      const selectedId = rootIdOf(visible);
      return selectNextCovered({ ...map, selectedId, query: '', cover }, visible);
    }
    case 'toggle-outline':
      return { ...map, isOutlineOpen: !map.isOutlineOpen };
    case 'leave':
      if (map.cover !== null) return { ...map, cover: null };
      return map.focusId === null ? map : { ...map, focusId: null };
    case 'search':
      return action.query === map.query ? map : { ...map, query: action.query };
  }
}

export function moveOn(map: MapState, outline: Outline): MapState {
  if (map.cover === null) return map;
  const rated = new Set([...map.cover.rated, map.selectedId]);
  return selectNextCovered(
    { ...map, cover: { ...map.cover, rated } },
    visibleOutline(outline, map),
  );
}

export function withCoverStep(map: MapState, step: CoverStep): MapState {
  return map.cover === null ? map : { ...map, cover: { ...map.cover, step } };
}

export function visibleOutline(outline: Outline, { focusId }: Pick<MapState, 'focusId'>): Outline {
  return focusId === null ? outline : branchOf(outline, focusId);
}

export function isCovered(map: MapState, visible: Outline, nodeId: string): boolean {
  return map.cover !== null && nodeId !== rootIdOf(visible) && !map.cover.open.has(nodeId);
}

export function coverPosition(
  visible: Outline,
  nodeId: string,
): { readonly position: number; readonly total: number } | null {
  const index = visible.findIndex(({ node }) => node.id === nodeId);
  return index < 1 ? null : { position: index, total: visible.length - 1 };
}

export function itemOf(outline: Outline, nodeId: string): OutlineItem | undefined {
  return outline.find(({ node }) => node.id === nodeId);
}

export function pathTo(outline: Outline, nodeId: string): readonly OutlineItem[] {
  const parentId = itemOf(outline, nodeId)?.parentId;
  const parent = parentId == null ? undefined : itemOf(outline, parentId);
  return parent === undefined ? [] : [...pathTo(outline, parent.node.id), parent];
}

function rootIdOf(outline: Outline): string {
  return outline[0]?.node.id ?? '';
}

function select(map: MapState, nodeId: string, outline: Outline): MapState {
  const settled = map.cover === null || map.cover.step === 'idle';
  if (nodeId === map.selectedId && settled) return map;
  const isVisible = itemOf(visibleOutline(outline, map), nodeId) !== undefined;
  const focusId = isVisible ? map.focusId : null;
  return withCoverStep({ ...map, selectedId: nodeId, focusId }, 'idle');
}

function reveal(map: MapState, outline: Outline): MapState {
  if (map.cover === null || !isCovered(map, visibleOutline(outline, map), map.selectedId)) {
    return map;
  }
  const open = new Set([...map.cover.open, map.selectedId]);
  return { ...map, cover: { ...map.cover, open, step: 'idle' } };
}

function withFocus(map: MapState, focusId: string | null, outline: Outline): MapState {
  const focused = withCoverStep({ ...map, focusId }, 'idle');
  const visible = visibleOutline(outline, focused);
  const { cover, selectedId } = focused;
  const needsPoint =
    cover !== null && (selectedId === rootIdOf(visible) || cover.rated.has(selectedId));
  return needsPoint ? selectNextCovered(focused, visible) : focused;
}

function selectNextCovered(map: MapState, visible: Outline): MapState {
  const from = visible.findIndex(({ node }) => node.id === map.selectedId);
  const next = [...visible.slice(from + 1), ...visible.slice(0, from + 1)].find(({ node }) =>
    isCovered(map, visible, node.id),
  );
  return next === undefined
    ? withCoverStep(map, 'done')
    : withCoverStep({ ...map, selectedId: next.node.id }, 'idle');
}
