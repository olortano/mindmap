import { type MouseEvent, useRef } from 'react';

/** The first click of a double click can put another control under the pointer, such as Cancel. */
export function useClickGuard(): (event: MouseEvent) => void {
  const clicked = useRef<Element | null>(null);
  return (event) => {
    const control = event.target instanceof Element ? event.target.closest('button, label') : null;
    if (event.detail > 1 && control !== clicked.current) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    clicked.current = control;
  };
}
