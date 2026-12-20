import { useSyncExternalStore } from 'react';

export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export function isTheme(value: unknown): value is Theme {
  return THEMES.some((theme) => theme === value);
}

const systemDark = () => matchMedia('(prefers-color-scheme: dark)');

function onSystemChange(notify: () => void): () => void {
  const query = systemDark();
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}

export function useSystemTheme(): Theme {
  return useSyncExternalStore(onSystemChange, () => (systemDark().matches ? 'dark' : 'light'));
}
