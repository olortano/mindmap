import type { ElkNode } from 'elkjs/lib/elk.bundled.js';
import { branchOf, type Outline } from '../domain/knowledge/outline';
import { countLabelLines } from './label-lines';

export interface LayoutNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface Point {
  readonly x: number;
  readonly y: number;
}

/** The line from a parent to a child, with the id of the child. */
export interface LayoutEdge {
  readonly id: string;
  readonly points: readonly Point[];
}

export interface MapLayout {
  readonly width: number;
  readonly height: number;
  readonly nodes: readonly LayoutNode[];
  readonly edges: readonly LayoutEdge[];
}

export const NODE_WIDTH = 208;
export const NODE_PADDING = 12;
export const LABEL_LINE_HEIGHT = 20;
export const STATE_LINE_HEIGHT = 20;

const OPTIONS = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.spacing.nodeNode': '16',
  'elk.spacing.edgeNode': '16',
  'elk.layered.spacing.nodeNodeBetweenLayers': '48',
  'elk.layered.spacing.edgeNodeBetweenLayers': '16',
  'elk.layered.mergeEdges': 'true',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.layered.crossingMinimization.forceNodeModelOrder': 'true',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
};

/** Places the nodes on both sides of the root. Equal input gives equal output on every machine. */
export async function layoutMindMap(outline: Outline, locale: 'pl' | 'en'): Promise<MapLayout> {
  // Loaded on first use: ELK is over 1 MB, and the app starts without a map.
  const { default: Elk } = await import('elkjs/lib/elk.bundled.js');
  const left = leftSide(outline);
  const graph: ElkNode = {
    id: 'map:',
    layoutOptions: OPTIONS,
    children: outline.map(({ node }) => ({
      id: node.id,
      width: NODE_WIDTH,
      height: nodeHeight(node.label[locale]),
    })),
    // ELK puts the target to the right of the source, so edges on the left start at the child.
    edges: outline.flatMap(({ node: { id }, parentId }) => {
      if (parentId === null) return [];
      const [source, target] = left.has(id) ? [id, parentId] : [parentId, id];
      return [{ id: `edge:${id}`, sources: [source], targets: [target] }];
    }),
  };
  const map = await new Elk().layout(graph);
  return {
    width: map.width ?? 0,
    height: map.height ?? 0,
    nodes: (map.children ?? []).map(({ id, x = 0, y = 0, width = 0, height = 0 }) => ({
      id,
      x,
      y,
      width,
      height,
    })),
    edges: (map.edges ?? []).map(({ id: edgeId, sections = [] }) => {
      const id = edgeId.slice('edge:'.length);
      const points = sections.flatMap(({ startPoint, bendPoints = [], endPoint }) =>
        [startPoint, ...bendPoints, endPoint].map(({ x, y }) => ({ x, y })),
      );
      return { id, points: left.has(id) ? points.reverse() : points };
    }),
  };
}

function nodeHeight(label: string): number {
  const lines = countLabelLines(label, NODE_WIDTH - 2 * NODE_PADDING);
  return 2 * NODE_PADDING + lines * LABEL_LINE_HEIGHT + STATE_LINE_HEIGHT;
}

function leftSide(outline: Outline): ReadonlySet<string> {
  const total = countLeaves(outline);
  const left = new Set<string>();
  let onTheRight = 0;
  for (const id of outline[0]?.childIds ?? []) {
    const branch = branchOf(outline, id);
    if (onTheRight < total / 2) onTheRight += countLeaves(branch);
    else for (const { node } of branch) left.add(node.id);
  }
  return left;
}

function countLeaves(outline: Outline): number {
  return outline.filter(({ childIds }) => childIds.length === 0).length;
}
