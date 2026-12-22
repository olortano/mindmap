/** In the order of the rail, so `Mod+1` to `Mod+8` follow it. The app opens on `subjects`. */
export const SECTIONS = [
  'map',
  'review',
  'tutor',
  'organizer',
  'intake',
  'glossary',
  'subjects',
  'data',
] as const;
export type Section = (typeof SECTIONS)[number];
