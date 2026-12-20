import { expect, it } from 'vitest';
import { branchOf, type Outline, outlineOf } from '../domain/knowledge/outline';
import { starterSubjects } from '../kb/starter-subjects';
import {
  type LayoutNode,
  layoutMindMap,
  type MapLayout,
  NODE_PADDING,
} from '../layout/mind-map-layout';

interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const MIN_GAP = 8;

const boxOf = ({ x, y, width, height }: LayoutNode, grow = 0): Box => ({
  left: x - grow,
  top: y - grow,
  right: x + width + grow,
  bottom: y + height + grow,
});

// ELK adds up floats, so touching boxes may overlap by a rounding error.
const overlap = (a: Box, b: Box) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1e-6 &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1e-6;

const crosses = (line: Box, box: Box) =>
  line.left < box.right - 1e-6 &&
  line.right > box.left + 1e-6 &&
  line.top < box.bottom - 1e-6 &&
  line.bottom > box.top + 1e-6;

const onBorder = ({ x, y }: { x: number; y: number }, { left, right, top, bottom }: Box) => {
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const inside = x > left - 1e-6 && x < right + 1e-6 && y > top - 1e-6 && y < bottom + 1e-6;
  return inside && (near(x, left) || near(x, right) || near(y, top) || near(y, bottom));
};

function flawsOf(outline: Outline, { width, height, nodes, edges }: MapLayout): string[] {
  const flaws: string[] = [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  nodes.forEach((node, index) => {
    const box = boxOf(node);
    if (box.left < 0 || box.top < 0 || box.right > width || box.bottom > height) {
      flaws.push(`${node.id} is outside the map`);
    }
    for (const other of nodes.slice(index + 1)) {
      if (overlap(boxOf(node, MIN_GAP), boxOf(other))) flaws.push(`${node.id} touches ${other.id}`);
    }
  });
  for (const { id, points } of edges) {
    const parentId = outline.find(({ node }) => node.id === id)?.parentId;
    const [child, parent] = [byId.get(id), byId.get(parentId ?? '')];
    const [start, end] = [points[0], points.at(-1)];
    if (!child || !parent || !start || !end || points.length < 2) {
      flaws.push(`the line to ${id} has no ends`);
      continue;
    }
    if (!onBorder(start, boxOf(parent)) || !onBorder(end, boxOf(child))) {
      flaws.push(`the line to ${id} does not join its nodes`);
    }
    points.slice(1).forEach((to, index) => {
      const from = points[index] ?? to;
      if (from.x !== to.x && from.y !== to.y) flaws.push(`the line to ${id} is slanted`);
      const line = {
        left: Math.min(from.x, to.x),
        top: Math.min(from.y, to.y),
        right: Math.max(from.x, to.x),
        bottom: Math.max(from.y, to.y),
      };
      for (const node of nodes) {
        const isEnd = node === child || node === parent;
        if (crosses(line, boxOf(node, isEnd ? -NODE_PADDING : MIN_GAP))) {
          flaws.push(`the line to ${id} runs through ${node.id}`);
        }
      }
    });
  }
  return flaws;
}

const total = { maps: 0, nodes: 0, edges: 0 };

for (const subject of starterSubjects()) {
  const whole = outlineOf(subject);
  const branches = whole.filter(({ parentId, childIds }) => parentId !== null && childIds.length);
  for (const locale of ['pl', 'en'] as const) {
    it(`draws ${subject.id} in ${locale} and each of its branches without collisions`, async () => {
      for (const outline of [whole, ...branches.map(({ node }) => branchOf(whole, node.id))]) {
        const map = await layoutMindMap(outline, locale);
        const root = outline[0]?.node.id;
        expect(map.nodes.map(({ id }) => id)).toEqual(outline.map(({ node }) => node.id));
        expect(map.edges).toHaveLength(outline.length - 1);
        expect(flawsOf(outline, map), `${root} in ${locale}`).toEqual([]);
        expect(await layoutMindMap(outline, locale)).toEqual(map);
        total.maps += 1;
        total.nodes += map.nodes.length;
        total.edges += map.edges.length;
      }
    });
  }
}

it('covers both subjects, both languages, the whole map and every branch', () => {
  console.info(
    `mind map layout: ${total.maps} maps, ${total.nodes} nodes, ${total.edges} lines, 0 collisions`,
  );
  expect(total.maps).toBeGreaterThan(4);
});
