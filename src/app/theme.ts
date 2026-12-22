import { useSyncExternalStore } from 'react';

export const THEME_CHOICES = ['light', 'dark', 'system'] as const;
export type ThemeChoice = (typeof THEME_CHOICES)[number];
export type Theme = Exclude<ThemeChoice, 'system'>;

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return THEME_CHOICES.some((choice) => choice === value);
}

const systemDark = () => matchMedia('(prefers-color-scheme: dark)');

function onSystemChange(notify: () => void): () => void {
  const query = systemDark();
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
}

export function useTheme(choice: ThemeChoice): Theme {
  const system = useSyncExternalStore(onSystemChange, () =>
    systemDark().matches ? 'dark' : 'light',
  );
  return choice === 'system' ? system : choice;
}
