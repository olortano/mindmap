import type { MindMapNode, Subject } from './subject';

export interface OutlineItem {
  readonly node: MindMapNode;
  /** Null for the root of this outline. */
  readonly parentId: string | null;
  /** 0 for the root of this outline. */
  readonly depth: number;
  readonly childIds: readonly string[];
}

/** A mind map read from top to bottom: depth-first, children in file order, root first. */
export type Outline = readonly OutlineItem[];

export type Step = 'previous' | 'next' | 'parent' | 'child' | 'first' | 'last';

export function outlineOf({ mindMap }: Pick<Subject, 'mindMap'>): Outline {
  const childrenOf = childrenByParent(mindMap.nodes);
  const outline: OutlineItem[] = [];
  const waiting = (childrenOf.get(null) ?? []).map((node) => ({ node, depth: 0 }));
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    const { node, depth } = next;
    const children = childrenOf.get(node.id) ?? [];
    outline.push({ node, parentId: node.parentId, depth, childIds: children.map(({ id }) => id) });
    waiting.push(...children.map((child) => ({ node: child, depth: depth + 1 })).reverse());
  }
  return outline;
}

/** The item and everything below it, as an outline of its own. */
export function branchOf(outline: Outline, rootId: string): Outline {
  const start = outline.findIndex(({ node }) => node.id === rootId);
  const root = outline[start];
  if (root === undefined) return [];
  const after = outline.findIndex(({ depth }, index) => index > start && depth <= root.depth);
  return outline.slice(start, after === -1 ? undefined : after).map((item) => ({
    ...item,
    parentId: item === root ? null : item.parentId,
    depth: item.depth - root.depth,
  }));
}

/**
 * The branch that focus mode shows for a node: the node itself if it has children, else its parent.
 * Null when that would be the whole outline.
 */
export function focusTarget(outline: Outline, nodeId: string): string | null {
  const item = find(outline, nodeId);
  if (item === undefined) return null;
  const target = item.childIds.length > 0 ? item : find(outline, item.parentId);
  return target === undefined || target.parentId === null ? null : target.node.id;
}

/** Where a key press leads. Returns the same id at an edge. */
export function stepFrom(outline: Outline, nodeId: string, step: Step): string {
  const index = outline.findIndex(({ node }) => node.id === nodeId);
  const item = outline[index];
  if (item === undefined) return nodeId;
  const targets: Record<Step, string | null | undefined> = {
    previous: outline[index - 1]?.node.id,
    next: outline[index + 1]?.node.id,
    parent: item.parentId,
    child: item.childIds[0],
    first: outline[0]?.node.id,
    last: outline.at(-1)?.node.id,
  };
  return targets[step] ?? nodeId;
}

/** Children of every node in file order. The root is the child of null. */
export function childrenByParent(
  nodes: readonly MindMapNode[],
): ReadonlyMap<string | null, readonly MindMapNode[]> {
  const children = new Map<string | null, MindMapNode[]>();
  for (const node of nodes) {
    const siblings = children.get(node.parentId);
    if (siblings === undefined) children.set(node.parentId, [node]);
    else siblings.push(node);
  }
  return children;
}

function find(outline: Outline, nodeId: string | null): OutlineItem | undefined {
  return outline.find(({ node }) => node.id === nodeId);
}
