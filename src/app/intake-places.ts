import type { UnfinishedSet } from '../domain/kb-intake/intake-draft';
import type { IntakePlace, IntakeTab } from '../domain/kb-intake/review-intake';
import { outlineOf } from '../domain/knowledge/outline';
import type { Topic } from '../domain/knowledge/subject';

export const INTAKE_TABS = [
  'map',
  'flashcards',
  'glossary',
  'exercises',
] as const satisfies readonly IntakeTab[];

/** What the editor shows. Every tab remembers its item. */
export interface Selection {
  readonly tab: IntakeTab;
  /** On the map null is the subject itself. In the other tabs it is the first item. */
  readonly items: Readonly<Record<IntakeTab, string | null>>;
}

export const FIRST_SELECTION: Selection = {
  tab: 'map',
  items: { map: null, flashcards: null, glossary: null, exercises: null },
};

export function withItem(selection: Selection, tab: IntakeTab, itemId: string | null): Selection {
  return { tab, items: { ...selection.items, [tab]: itemId } };
}

export function openPlace(selection: Selection, { tab, itemId }: IntakePlace): Selection {
  return tab === 'subject' ? withItem(selection, 'map', null) : withItem(selection, tab, itemId);
}

/** From top to bottom of the outline, which is the order that the student sees and counts. */
export function topicsInOutline({ mindMap, topics }: UnfinishedSet['subject']): readonly Topic[] {
  return outlineOf({ mindMap }).flatMap(
    ({ node }) => topics.find(({ id }) => id === node.topicId) ?? [],
  );
}

/** The position of the item, or of the first one when it is gone. -1 when there is none. */
export function positionOf(items: readonly { readonly id: string }[], id: string | null): number {
  const position = items.findIndex((item) => item.id === id);
  return position === -1 && items.length > 0 ? 0 : position;
}

/** The item that takes the place of a removed one: the next, else the one before. */
export function neighbourOf(items: readonly { readonly id: string }[], id: string): string | null {
  const position = items.findIndex((item) => item.id === id);
  return (items[position + 1] ?? items[position - 1])?.id ?? null;
}

export function tabAfter(tab: IntakeTab, key: string): IntakeTab | null {
  const position = INTAKE_TABS.indexOf(tab);
  const last = INTAKE_TABS.length - 1;
  const targets: Readonly<Record<string, number>> = {
    ArrowRight: position === last ? 0 : position + 1,
    ArrowLeft: position === 0 ? last : position - 1,
    Home: 0,
    End: last,
  };
  return INTAKE_TABS[targets[key] ?? -1] ?? null;
}

/**
 * The fields to look for, the best one first. A problem can name a whole pair of texts, or a detail
 * such as the kind of a source that has no field of its own.
 */
export function fieldCandidates(field: string): readonly string[] {
  if (field === '') return [];
  const [root = ''] = field.split(/[.[]/);
  return [...new Set([field, `${field}.pl`, `${field}.name`, `${root}.note`, `${root}.pl`, root])];
}
