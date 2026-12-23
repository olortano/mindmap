/** What `scripts/check-maps.ts` runs on a real file: the app's own way to a map, then its rules. */
import { makeDeviceMap, makeModelMap } from '../app/topic-map';
import { addedNumbers, checkDetails } from '../domain/course/map-details';
import { allNotes, type MapNote, noteProblems } from '../domain/course/map-note';
import { MODEL_SHARE } from '../domain/course/model-check';
import { type Place, partsOf } from '../domain/course/place';
import type { TopicFile } from '../domain/course/topic';
import type { StudySet } from '../domain/kb-intake/study-set';
import { fold } from '../domain/knowledge/fold';
import type { MindMapNode } from '../domain/knowledge/subject';
import type { ProviderSettings } from '../domain/tutor/provider';
import { readTopics, saveTopic, saveTopicFile } from '../storage/course-topics';
import { inMemoryDatabase } from './in-memory-database';

/** A detail that a person picked from the file: all the phrases must be in the nodes of its page. */
type ListedItem = readonly [page: number, name: string, phrases: readonly string[]];

interface MapJob {
  readonly file: TopicFile;
  readonly title: string;
  readonly settings: ProviderSettings | null;
  readonly items: readonly ListedItem[];
}

interface MapReport {
  readonly problems: number;
  readonly summary: string;
  readonly markdown: string;
  readonly set: StudySet;
}

export async function checkMap({ file, title, settings, items }: MapJob): Promise<MapReport> {
  const set = await makeMap(file, title, settings);
  const { roots, intro } = notesOf(set, file);
  const notes = allNotes(roots);
  const parts = partsOf(file);
  const broken = notes.flatMap((note) => noteProblems(note).map((problem) => ({ note, problem })));
  // The note of the root holds the text above the first heading.
  const details = checkDetails(
    parts,
    intro === null ? roots : [intro, ...roots],
    settings === null ? 1 : MODEL_SHARE,
  );
  const missing = details.filter(({ holder }) => holder === null);
  const added = addedNumbers(parts, roots);
  const listed = items.map(([page, name, phrases]) => ({
    page,
    name,
    holders: holdersOf(intro === null ? notes : [intro, ...notes], page, phrases),
  }));
  const lost = listed.filter(({ holders }) => holders === null);
  const lostWords = settings === null ? wordsNotIn(set, file) : [];
  const depth = Math.max(0, ...notes.map(({ id }) => depthOf(roots, id)));
  const summary = [
    `${notes.length} nodes, ${roots.length} main branches, ${depth} levels`,
    `${broken.length} broken rules`,
    `${details.length - missing.length}/${details.length} lines found`,
    `${added.length} added numbers`,
    ...(settings === null ? [`${lostWords.length} words of the raw text lost`] : []),
    `${listed.length - lost.length}/${listed.length} of the list by hand`,
  ].join(' | ');
  const where = (place: Place) => (place.kind === 'file' ? '' : `${place.number}`);
  const markdown = [
    `# ${file.name}`,
    summary,
    '## Broken rules',
    ...broken.map(({ note, problem }) => `- ${problem}: ${note.title.pl}`),
    ...added.map(({ note, number }) => `- added number ${number}: ${note.title.pl}`),
    ...lostWords.map((word) => `- word of the raw text that is not on the map: ${word}`),
    '## List by hand',
    ...listed.map(
      ({ page, name, holders }) =>
        `- [${holders === null ? ' ' : 'x'}] ${page || ''} ${name} → ${holders?.join(' + ') ?? 'MISSING'}`,
    ),
    '## Every line of the material',
    ...details.map(
      ({ holder, place, text }) =>
        `- [${holder === null ? ' ' : 'x'}] ${where(place)} ${text} → ${holder?.title.pl ?? 'MISSING'}`,
    ),
    '## The map',
    ...outline(roots, 0),
  ].join('\n');
  const problems = broken.length + missing.length + added.length + lost.length;
  return { problems, summary, markdown, set };
}

async function makeMap(
  file: TopicFile,
  title: string,
  settings: ProviderSettings | null,
): Promise<StudySet> {
  const database = inMemoryDatabase();
  const topic = {
    id: '00000000-0000-4000-8000-000000000001',
    subjectId: 'check',
    label: '',
    title,
    position: 0,
    updatedAt: 0,
  };
  await saveTopic(database, topic);
  await saveTopicFile(database, topic.id, file);
  const request = { database, topic, now: () => 0 };
  const result =
    settings === null
      ? await makeDeviceMap(request)
      : await makeModelMap(
          {
            ...request,
            settings,
            signal: new AbortController().signal,
            onProgress: ({ finished, total }) => console.log(`      ${finished}/${total}`),
          },
          { readKey: async () => null, isOnline: () => true },
        );
  const [saved] = await readTopics(database);
  if (result.status !== 'made' || !saved?.map) throw new Error(JSON.stringify(result));
  return saved.map.set;
}

interface MapOfFile {
  readonly roots: readonly MapNote[];
  readonly intro: MapNote | null;
}

/** Reads the map back from what the app stored, so the check sees what the student sees. */
function notesOf({ subject }: StudySet, file: TopicFile): MapOfFile {
  const { nodes } = subject.mindMap;
  const read = ({ id, label, topicId }: MindMapNode): Omit<MapNote, 'children'> | null => {
    const topic = subject.topics.find((other) => other.id === topicId);
    if (topic === undefined) return null;
    return { id, title: label, note: topic.body, places: placesIn(topic.place?.pl ?? '', file) };
  };
  const childrenOf = (parentId: string): readonly MapNote[] =>
    nodes
      .filter((node) => node.parentId === parentId)
      .map((node) => ({
        ...(read(node) ?? { id: node.id, title: node.label, note: { pl: '', en: '' }, places: [] }),
        children: childrenOf(node.id),
      }));
  const root = nodes.find((node) => node.parentId === null);
  if (root === undefined) throw new Error('The map has no root');
  const intro = read(root);
  return { roots: childrenOf(root.id), intro: intro === null ? null : { ...intro, children: [] } };
}

function placesIn(text: string, file: TopicFile): readonly Place[] {
  if (text === '') return [];
  const kind = /^slajd/.test(text) ? 'slide' : /^stron/.test(text) ? 'page' : null;
  if (kind === null) return [{ kind: 'file', file: file.name }];
  return [...text.matchAll(/(\d+)(?:–(\d+))?/g)].flatMap(([, from, to = from]) =>
    Array.from({ length: Number(to) - Number(from) + 1 }, (_, index) => ({
      kind,
      file: file.name,
      number: Number(from) + index,
    })),
  );
}

const plain = (text: string) =>
  fold(text)
    .replace(/[*_`\\]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/(?<=\d) (?=\d{3}(?!\d))/g, '');

function holdersOf(notes: readonly MapNote[], page: number, phrases: readonly string[]) {
  const near = notes.filter(
    ({ places }) =>
      page === 0 || places.some((place) => place.kind === 'file' || place.number === page),
  );
  const holders = phrases.map((phrase) =>
    near.find(({ title, note }) => plain(`${title.pl}\n${note.pl}`).includes(plain(phrase))),
  );
  if (holders.includes(undefined)) return null;
  return [...new Set(holders.map((holder) => holder?.title.pl ?? ''))];
}

/**
 * The text as it was imported, before the app takes page numbers and running headers off it. A map
 * from the device quotes, so each word has to be there. The words come without line breaks and
 * hyphens, because a PDF can split them.
 */
function wordsNotIn({ subject }: StudySet, file: TopicFile): readonly string[] {
  const joined = (text: string) => fold(text).replace(/[^\p{L}\p{N}]+/gu, '');
  const { title, topics, mindMap } = subject;
  const map = joined(
    [
      title.pl,
      ...mindMap.nodes.map(({ label }) => label.pl),
      ...topics.map(({ body }) => body.pl),
    ].join(' '),
  );
  const raw = file.pages
    .map(({ text }) =>
      text.replace(/\]\([^)\s]*\)/g, '] ').replace(/^#+\s*(?:slajd|slide)\s+\d+/gim, ''),
    )
    .join('\n');
  const words = fold(raw).match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(words)].filter((word) => !/^\d{1,3}$/.test(word) && !map.includes(word));
}

function depthOf(notes: readonly MapNote[], id: string): number {
  for (const note of notes) {
    if (note.id === id) return 1;
    const below = depthOf(note.children, id);
    if (below > 0) return below + 1;
  }
  return 0;
}

function outline(notes: readonly MapNote[], level: number): readonly string[] {
  return notes.flatMap(({ title, note, children }) => [
    `${'  '.repeat(level)}- **${title.pl}**: ${note.pl.replace(/\n+/g, ' / ')}`,
    ...outline(children, level + 1),
  ]);
}
