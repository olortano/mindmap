export const SECTIONS = ['subjects', 'map', 'review', 'organizer', 'glossary', 'data'] as const;
export type Section = (typeof SECTIONS)[number];
