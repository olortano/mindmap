export interface View {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export type Rect = Point & Size;

export const MIN_SCALE = 0.3;
export const MAX_SCALE = 2;
const FIT_MARGIN = 12;
const VISIBLE_MARGIN = 8;

const between = (min: number, value: number, max: number) => Math.min(max, Math.max(min, value));

export function zoomAt(view: View, factor: number, point: Point): View {
  const smallest = Math.min(MIN_SCALE, view.scale);
  const scale = between(smallest, view.scale * factor, MAX_SCALE);
  const ratio = scale / view.scale;
  return {
    x: point.x - (point.x - view.x) * ratio,
    y: point.y - (point.y - view.y) * ratio,
    scale,
  };
}

export function panBy(view: View, dx: number, dy: number): View {
  return { ...view, x: view.x + dx, y: view.y + dy };
}

export function centerOn(rect: Rect, scale: number, canvas: Size): View {
  return {
    x: canvas.width / 2 - (rect.x + rect.width / 2) * scale,
    y: canvas.height / 2 - (rect.y + rect.height / 2) * scale,
    scale,
  };
}

export function fit(content: Size, canvas: Size): View {
  const scale = Math.min(
    1,
    Math.max(1, canvas.width - 2 * FIT_MARGIN) / content.width,
    Math.max(1, canvas.height - 2 * FIT_MARGIN) / content.height,
  );
  return centerOn({ x: 0, y: 0, ...content }, scale, canvas);
}

export function clamp(view: View, content: Size, canvas: Size): View {
  const middle = { x: canvas.width / 2, y: canvas.height / 2 };
  return {
    x: between(middle.x - content.width * view.scale, view.x, middle.x),
    y: between(middle.y - content.height * view.scale, view.y, middle.y),
    scale: view.scale,
  };
}

export function isFullyVisible(view: View, rect: Rect, canvas: Size): boolean {
  const left = rect.x * view.scale + view.x;
  const top = rect.y * view.scale + view.y;
  return (
    left >= VISIBLE_MARGIN &&
    top >= VISIBLE_MARGIN &&
    left + rect.width * view.scale <= canvas.width - VISIBLE_MARGIN &&
    top + rect.height * view.scale <= canvas.height - VISIBLE_MARGIN
  );
}
