import {
  type RefObject,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import type { MapLayout } from '../layout/mind-map-layout';
import {
  centerOn,
  clamp,
  fit,
  isFullyVisible,
  type Point,
  panBy,
  type Size,
  type View,
  zoomAt,
} from './viewport';

const ZOOM_STEP = 1.25;
const WHEEL_ZOOM_SPEED = 0.01;
const WHEEL_LINE_HEIGHT = 16;
const DRAG_THRESHOLD = 4;

/** WebKit's own pinch event. The DOM types do not know it. */
interface GestureEvent extends UIEvent {
  readonly scale: number;
  readonly clientX: number;
  readonly clientY: number;
}

export interface Camera {
  readonly view: View;
  readonly isSmooth: boolean;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly zoomToFit: () => void;
}

export function useCamera(
  canvas: RefObject<HTMLElement | null>,
  layout: MapLayout | null,
  selectedId: string,
): Camera {
  const [{ view, isSmooth }, setCamera] = useState({
    view: { x: 0, y: 0, scale: 1 } satisfies View as View,
    isSmooth: false,
  });

  const move = (change: (view: View, size: Size) => View, smooth: boolean) => {
    const element = canvas.current;
    if (element === null || layout === null) return;
    const size = { width: element.clientWidth, height: element.clientHeight };
    setCamera((camera) => {
      const next = change(camera.view, size);
      if (next === camera.view) return camera;
      return { view: clamp(next, layout, size), isSmooth: smooth };
    });
  };

  const showSelected = (current: View, size: Size): View => {
    const node = layout?.nodes.find(({ id }) => id === selectedId);
    if (node === undefined || isFullyVisible(current, node, size)) return current;
    return centerOn(node, current.scale, size);
  };

  const startAtSelected = useEffectEvent(() =>
    move((_, size) => {
      const node = layout?.nodes.find(({ id }) => id === selectedId);
      return node === undefined ? { x: 0, y: 0, scale: 1 } : centerOn(node, 1, size);
    }, false),
  );
  const followSelection = useEffectEvent(() => move(showSelected, true));

  const shown = useRef<{ layout: MapLayout | null; selectedId: string } | null>(null);
  useLayoutEffect(() => {
    if (shown.current?.layout !== layout) startAtSelected();
    else if (shown.current.selectedId !== selectedId) followSelection();
    shown.current = { layout, selectedId };
  }, [layout, selectedId]);

  const keepMiddle = useEffectEvent((dx: number, dy: number) =>
    move((current, size) => showSelected(panBy(current, dx / 2, dy / 2), size), false),
  );
  const pan = useEffectEvent((dx: number, dy: number) =>
    move((current) => panBy(current, dx, dy), false),
  );
  const zoom = useEffectEvent((factor: number, { x, y }: Point) => {
    const box = canvas.current?.getBoundingClientRect();
    if (box === undefined) return;
    move((current) => zoomAt(current, factor, { x: x - box.left, y: y - box.top }), false);
  });

  // React attaches wheel listeners as passive, which could not stop the page from zooming itself.
  useEffect(() => {
    const element = canvas.current;
    if (element === null) return;
    const listeners = new AbortController();
    const options = { signal: listeners.signal, passive: false };

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE_HEIGHT : 1;
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * unit * WHEEL_ZOOM_SPEED);
        zoom(factor, { x: event.clientX, y: event.clientY });
      } else pan(-event.deltaX * unit, -event.deltaY * unit);
    };
    element.addEventListener('wheel', onWheel, options);

    let pinched = 1;
    const onGesture = (event: Event) => {
      event.preventDefault();
      const { scale, clientX, clientY } = event as GestureEvent;
      if (event.type === 'gesturechange') zoom(scale / pinched, { x: clientX, y: clientY });
      pinched = scale;
    };
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
      element.addEventListener(type, onGesture, options);
    }

    addDragListeners(element, pan, listeners.signal);

    let size = { width: element.clientWidth, height: element.clientHeight };
    const observer = new ResizeObserver(() => {
      const next = { width: element.clientWidth, height: element.clientHeight };
      const [dx, dy] = [next.width - size.width, next.height - size.height];
      size = next;
      if (dx !== 0 || dy !== 0) keepMiddle(dx, dy);
    });
    observer.observe(element);

    return () => {
      listeners.abort();
      observer.disconnect();
    };
  }, [canvas]);

  const zoomMiddle = (factor: number) =>
    move(
      (current, { width, height }) => zoomAt(current, factor, { x: width / 2, y: height / 2 }),
      true,
    );
  return {
    view,
    isSmooth,
    zoomIn: () => zoomMiddle(ZOOM_STEP),
    zoomOut: () => zoomMiddle(1 / ZOOM_STEP),
    zoomToFit: () => move((current, size) => (layout ? fit(layout, size) : current), true),
  };
}

function addDragListeners(
  element: HTMLElement,
  onDrag: (dx: number, dy: number) => void,
  signal: AbortSignal,
): void {
  let last: Point | null = null;
  let isDragging = false;

  const onDown = ({ button, clientX, clientY }: PointerEvent) => {
    if (button === 0) last = { x: clientX, y: clientY };
  };
  const onMove = ({ buttons, pointerId, clientX, clientY }: PointerEvent) => {
    // A button released outside the canvas sends no pointerup here.
    if (buttons === 0) last = null;
    if (last === null) return;
    const [dx, dy] = [clientX - last.x, clientY - last.y];
    if (!isDragging) {
      if (Math.hypot(dx, dy) <= DRAG_THRESHOLD) return;
      isDragging = true;
      element.dataset.dragging = '';
      element.setPointerCapture(pointerId);
    }
    last = { x: clientX, y: clientY };
    onDrag(dx, dy);
  };
  const onEnd = () => {
    last = null;
    delete element.dataset.dragging;
    // The click of this press comes right after it, before any timer.
    setTimeout(() => {
      isDragging = false;
    }, 0);
  };
  const onClick = (event: MouseEvent) => {
    if (isDragging) event.stopPropagation();
  };

  element.addEventListener('pointerdown', onDown, { signal });
  element.addEventListener('pointermove', onMove, { signal });
  element.addEventListener('pointerup', onEnd, { signal });
  element.addEventListener('pointercancel', onEnd, { signal });
  element.addEventListener('click', onClick, { signal, capture: true });
}
