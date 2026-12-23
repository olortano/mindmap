import { freeId } from '../kb-intake/slug';
import type { StudySet } from '../kb-intake/study-set';
import { fold } from '../knowledge/fold';
import type { LocalizedText, MindMapNode, SourceRef, Subject, Topic } from '../knowledge/subject';
import { type Place, placeText } from './place';
import { type CourseTopic, mapSubjectId, topicName } from './topic';

/** A node of a map as docs/map-spec.md describes it. Both ways to make a map end with these. */
export interface MapNote {
  /** A slug. Progress is saved by it, so it must not depend on anything but the material. */
  readonly id: string;
  readonly title: LocalizedText;
  /** Blank lines separate paragraphs. */
  readonly note: LocalizedText;
  readonly places: readonly Place[];
  readonly children: readonly MapNote[];
}

/** The root carries the name of the topic, and a note when some of the text belongs to no other node. */
export type MapRoot = Pick<MapNote, 'places' | 'children'> & {
  readonly note: LocalizedText | null;
};

export type NoteProblem = 'slide-title' | 'no-note' | 'repeats-title' | 'cut-off' | 'no-source';

const SLIDE_TITLE = /^\W*(?:slajdy?|slides?|strony?|pages?)\s*(?:nr\.?\s*)?\d/i;

/** Every node of a map, parents first. */
export function allNotes(notes: readonly MapNote[]): readonly MapNote[] {
  return notes.flatMap((note) => [note, ...allNotes(note.children)]);
}

/** The rules of docs/map-spec.md that code can check on a single node. */
export function noteProblems({ title, note, places }: MapNote): readonly NoteProblem[] {
  const problems = new Set<NoteProblem>();
  for (const locale of ['pl', 'en'] as const) {
    const [name, text] = [title[locale].trim(), note[locale].trim()];
    if (SLIDE_TITLE.test(name)) problems.add('slide-title');
    if (text === '') problems.add('no-note');
    else if (bare(text) === bare(name)) problems.add('repeats-title');
    if (/(?:…|\[…\]|\.\.\.|;\s*\d{1,3}\.)$/.test(text)) problems.add('cut-off');
  }
  if (places.length === 0) problems.add('no-source');
  return [...problems];
}

/** What is left to compare when only the words count. */
export const bare = (text: string) =>
  fold(text)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export interface MapParts
  extends Pick<StudySet, 'flashcards'>,
    Pick<Subject, 'description' | 'glossary' | 'exercises'> {
  readonly sourceRef: SourceRef;
  /** Terms of the glossary by the id of the node that explains them. */
  readonly glossaryIds: ReadonlyMap<string, readonly string[]>;
}

/** The only way from notes to a map in the app. The ids of `root` must be unique. */
export function toStudySet(
  topic: CourseTopic,
  root: MapRoot,
  { sourceRef, glossaryIds, flashcards, ...rest }: MapParts,
  now: number,
): StudySet {
  const name = topicName(topic);
  const title: LocalizedText = { pl: name, en: name };
  const notes = allNotes(root.children);
  const taken = new Set(notes.map(({ id }) => id));
  const rootId = freeId('root', (id) => taken.has(id));
  const files = new Set(
    [...root.places, ...notes.flatMap(({ places }) => places)].map((place) => place.file),
  );
  const toTopic = ({ id, title, note, places }: Omit<MapNote, 'children'>): Topic => ({
    id,
    title,
    summary: note,
    body: note,
    glossaryIds: glossaryIds.get(id) ?? [],
    sourceRef,
    place: placeText(places, files.size > 1),
  });
  const nodesOf = (children: readonly MapNote[], parentId: string): readonly MindMapNode[] =>
    children.flatMap((note) => [
      { id: note.id, label: note.title, parentId, topicId: note.id },
      ...nodesOf(note.children, note.id),
    ]);
  return {
    subject: {
      id: mapSubjectId(topic.id),
      title,
      ...rest,
      mindMap: {
        nodes: [
          {
            id: rootId,
            label: title,
            parentId: null,
            ...(root.note === null ? {} : { topicId: rootId }),
          },
          ...nodesOf(root.children, rootId),
        ],
      },
      topics: [
        ...(root.note === null ? [] : [toTopic({ ...root, id: rootId, title, note: root.note })]),
        ...notes.map(toTopic),
      ],
    },
    flashcards,
    appliedAt: now,
  };
}
