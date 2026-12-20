import { describe, expect, it } from 'vitest';
import {
  centerOn,
  clamp,
  fit,
  isFullyVisible,
  MAX_SCALE,
  MIN_SCALE,
  panBy,
  type View,
  zoomAt,
} from './viewport';

const canvas = { width: 800, height: 400 };
const content = { width: 1600, height: 1400 };
const start: View = { x: -100, y: -50, scale: 1 };

const contentAt = (view: View, x: number, y: number) => ({
  x: (x - view.x) / view.scale,
  y: (y - view.y) / view.scale,
});

describe('zoomAt', () => {
  it('keeps the point under the pointer in place', () => {
    const before = contentAt(start, 300, 120);
    for (const factor of [1.25, 0.6]) {
      const zoomed = zoomAt(start, factor, { x: 300, y: 120 });
      expect(zoomed.scale).toBeCloseTo(factor);
      expect(contentAt(zoomed, 300, 120).x).toBeCloseTo(before.x);
      expect(contentAt(zoomed, 300, 120).y).toBeCloseTo(before.y);
    }
  });

  it('stops at the smallest and largest scale without drifting', () => {
    const point = { x: 10, y: 10 };
    const far = zoomAt(start, 0.001, point);
    const near = zoomAt(start, 1000, point);
    expect([far.scale, near.scale]).toEqual([MIN_SCALE, MAX_SCALE]);
    expect(zoomAt(near, 2, point)).toEqual(near);
  });
});

it('puts the middle of a node in the middle of the canvas', () => {
  const view = centerOn({ x: 1000, y: 600, width: 200, height: 60 }, 1.5, canvas);
  expect(contentAt(view, 400, 200)).toEqual({ x: 1100, y: 630 });
});

describe('fit', () => {
  it('shows the whole map with a margin', () => {
    const tall = { width: 1000, height: 1880 };
    const view = fit(tall, canvas);
    expect(view.scale).toBeCloseTo(0.2);
    expect(view.y).toBeCloseTo(12);
    expect(view.x * 2 + tall.width * view.scale).toBeCloseTo(canvas.width);
  });

  it('does not magnify a small branch', () => {
    expect(fit({ width: 200, height: 60 }, canvas).scale).toBe(1);
  });

  it('can be zoomed in from, but not further out, when it is below the smallest scale', () => {
    const tiny = fit({ width: 1000, height: 1880 }, canvas);
    expect(tiny.scale).toBeLessThan(MIN_SCALE);
    expect(zoomAt(tiny, 0.8, { x: 0, y: 0 })).toEqual(tiny);
    expect(zoomAt(tiny, 1.25, { x: 0, y: 0 }).scale).toBeCloseTo(0.25);
  });
});

it('never lets the map leave the canvas', () => {
  for (const scale of [MIN_SCALE, 1, MAX_SCALE]) {
    for (const [dx, dy] of [
      [1e6, 1e6],
      [-1e6, -1e6],
    ] as const) {
      const view = clamp(panBy({ ...start, scale }, dx, dy), content, canvas);
      const middle = contentAt(view, 400, 200);
      expect(middle.x).toBeGreaterThanOrEqual(0);
      expect(middle.x).toBeLessThanOrEqual(content.width + 1e-6);
      expect(middle.y).toBeGreaterThanOrEqual(0);
      expect(middle.y).toBeLessThanOrEqual(content.height + 1e-6);
    }
  }
  expect(clamp(start, content, canvas)).toEqual(start);
});

it('tells a node that is cut off from one that is fully visible', () => {
  const node = { x: 120, y: 70, width: 208, height: 64 };
  expect(isFullyVisible(start, node, canvas)).toBe(true);
  expect(isFullyVisible(panBy(start, -30, 0), node, canvas)).toBe(false);
  expect(isFullyVisible(panBy(start, 0, 330), node, canvas)).toBe(false);
});
