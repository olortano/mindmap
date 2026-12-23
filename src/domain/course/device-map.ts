import { toSlug } from '../kb-intake/slug';
import type { StudySet } from '../kb-intake/study-set';
import { fold } from '../knowledge/fold';
import type { LocalizedText, SourceRef } from '../knowledge/subject';
import { redactApiKeys } from '../redaction/redact-api-keys';
import { isEmpty, readFile } from './device-file';
import { bare, type MapNote, type MapRoot, toStudySet } from './map-note';
import type { Place } from './place';
import { type Content, hasText, placesOf, type Section } from './sections';
import { type CourseTopic, type TopicFile, type TopicMap, topicName } from './topic';

const SOURCE: SourceRef = {
  type: 'textbook-citation',
  note: "Taken word for word from the student's own file.",
};

/** Makes a map without a model and without a network. Null when the files hold nothing to read. */
export function buildDeviceMap(
  topic: CourseTopic,
  files: readonly TopicFile[],
  now: number,
): StudySet | null {
  const read = files
    .map((file) => ({ file, content: readFile(file) }))
    .filter(({ content }) => !isEmpty(content));
  const [first, ...others] = read;
  if (first === undefined) return null;
  const content =
    others.length === 0
      ? withoutOnlyChild(first.content, topicName(topic))
      : { places: [], paragraphs: [], children: branchesOf(read) };
  const count = read.length;
  return toStudySet(
    topic,
    rootOf(content),
    {
      description: {
        pl: `Mapa powstała z ${count} ${count === 1 ? 'pliku' : 'plików'}.`,
        en: `This map was made from ${count} ${count === 1 ? 'file' : 'files'}.`,
      },
      sourceRef: SOURCE,
      glossaryIds: new Map(),
      glossary: [],
      exercises: [],
      flashcards: [],
    },
    now,
  );
}

interface ReadFile {
  readonly file: TopicFile;
  readonly content: Content;
}

function branchesOf(read: readonly ReadFile[]): readonly Section[] {
  const stems = read.map(({ file }) => file.name.replace(/\.[^.]*$/, '').trim());
  return read.map(({ file, content }, index) => {
    const stem = stems[index] ?? '';
    const isClear = hasText(stem) && stems.indexOf(stem) === stems.lastIndexOf(stem);
    const title = isClear ? stem : file.name;
    const inner = withoutOnlyChild(content, title);
    const whole: Place = { kind: 'file', file: file.name };
    return { ...inner, title, places: inner.places.length > 0 ? inner.places : [whole] };
  });
}

/** One heading above all others is the title of the file. As a node it would only cost a level. */
function withoutOnlyChild(content: Content, parentTitle: string): Content {
  const [only, ...others] = content.children;
  if (only === undefined || others.length > 0 || only.children.length === 0) return content;
  const isKnown = fold(parentTitle).includes(fold(only.title));
  return {
    places: placesOf([content, only]),
    paragraphs: [...content.paragraphs, ...(isKnown ? [] : [only.title]), ...only.paragraphs],
    children: only.children,
  };
}

const both = (text: string): LocalizedText => ({ pl: text, en: text });

function rootOf(content: Content): MapRoot {
  const { children, lines, places } = notesOf(content.children, newIds());
  const left = lines.flatMap(({ isKept, text }) => (isKept ? [] : [text]));
  const note = noteFrom([...content.paragraphs, ...left], '');
  return {
    places: placesOf([content, { places }]),
    note: note === '' ? null : both(note),
    children,
  };
}

/** The titles of the sections, and which of them became notes. */
interface Notes {
  readonly children: readonly MapNote[];
  readonly lines: readonly { readonly text: string; readonly isKept: boolean }[];
  /** Of the titles that did not. */
  readonly places: readonly Place[];
}

type NewId = (title: string) => string;
const MAX_ID = 64;

/** What a slide draws in front of a line. */
const ARROW = /^(?:->|=>|[→➔➢*•–—-])\s*(?=\S)/u;

/** A title that has nothing to say about itself is no note. It stays in the text above it. */
function notesOf(sections: readonly Section[], newId: NewId): Notes {
  const children: MapNote[] = [];
  const places: Place[] = [];
  const lines = sections.map((section) => {
    const note = noteOf(section, newId);
    if (note === null) places.push(...section.places);
    else children.push(note);
    return { text: section.title, isKept: note !== null };
  });
  return { children, lines, places };
}

function noteOf(repeated: Section, newId: NewId): MapNote | null {
  const section = withoutEcho(repeated);
  const { paragraphs } = section;
  const title = section.title.replace(ARROW, '');
  const own = noteFrom(paragraphs, title);
  if (own === '' && section.children.length === 0) return null;
  const id = newId(title);
  const { children, lines, places } = notesOf(section.children, newId);
  const left = lines.flatMap(({ isKept, text }) => (isKept ? [] : [text]));
  // A note above others that says nothing itself names them.
  const names = own === '' ? lines.map(({ text }) => text) : left;
  const named = noteFrom([...paragraphs, names.join('\n')], title);
  // "Tożsamość ≠ wizerunek": its parts have the same names, so they come with what they say.
  const explained = children.map((child) => `${child.title.pl}: ${child.note.pl}`);
  const note = named === '' ? explained.join('\n\n') : named;
  return {
    id,
    title: both(title),
    note: both(note),
    places: placesOf([section, { places }]),
    children,
  };
}

/** A section whose only part has the same title is that part. */
function withoutEcho(section: Section): Section {
  const [only, ...others] = section.children;
  if (only === undefined || others.length > 0 || bare(only.title) !== bare(section.title)) {
    return section;
  }
  return withoutEcho({
    title: section.title,
    places: placesOf([section, only]),
    paragraphs: [...section.paragraphs, ...only.paragraphs],
    children: only.children,
  });
}

/** Empty when the text only repeats the title. */
function noteFrom(paragraphs: readonly string[], title: string): string {
  // One text twice would give two paragraphs on the screen the same key.
  const texts = [...new Set(paragraphs.filter(hasText))];
  // Dots that the author left open at the end would look like a text that was cut.
  const text = texts.join('\n\n').replace(/[\s.…]*(?:…|\.\.\.|\[…\])$/, '');
  return bare(text) === bare(title) ? '' : text;
}

/** Progress is saved by id, so it follows from the title alone. */
function newIds(): NewId {
  const taken = new Set<string>();
  const counts = new Map<string, number>();
  return (title) => {
    const slug = idOf(title);
    let count = counts.get(slug) ?? 1;
    let id = slug;
    while (taken.has(id)) {
      count += 1;
      const suffix = `-${count}`;
      id = `${slug.slice(0, MAX_ID - suffix.length).replace(/-$/, '')}${suffix}`;
    }
    counts.set(slug, count);
    taken.add(id);
    return id;
  };
}

function idOf(title: string): string {
  const slug = toSlug(title) || 'part';
  // It may get a number, and "sk-learn-linear-regression-2" looks like an API key.
  const numbered = `${slug}-2`;
  return redactApiKeys(numbered) === numbered ? slug : slug.replaceAll('-', '');
}

/** Ends a text that was cut in a saved map from before the limit on size was dropped. */
const LEFT_OUT = '[…]';

export function leavesTextOut({ madeBy, set }: TopicMap): boolean {
  return (
    madeBy === 'device' &&
    set.subject.topics.some(({ body, place }) => place === undefined && body.pl.endsWith(LEFT_OUT))
  );
}
