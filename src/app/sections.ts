export const SECTIONS = ['subjects', 'map', 'review', 'glossary', 'data'] as const;
export type Section = (typeof SECTIONS)[number];
