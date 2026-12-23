import { freeId, toSlug } from '../kb-intake/slug';
import type { StudySet } from '../kb-intake/study-set';
import { fold } from '../knowledge/fold';
import type { LocalizedText, MindMapNode, SourceRef, Topic } from '../knowledge/subject';
import { redactApiKeys } from '../redaction/redact-api-keys';
import {
  type Content,
  cutPlace,
  EMPTY,
  endsSentence,
  hasText,
  isEmpty,
  MAX_BODY,
  MAX_LABEL,
  readFile,
  type Section,
  sentenceEnds,
  shorten,
} from './sections';
import { type CourseTopic, mapSubjectId, type TopicFile, type TopicMap, topicName } from './topic';

const MAX_NODES = 60;
const MAX_CHILDREN = 8;
/** With the root. */
const MAX_LEVELS = 4;
const MAX_SUMMARY = 200;

/**
 * Makes a map without a model and without a network. Null when the files hold nothing to read. A map
 * that nobody saves can hold the whole text of its files.
 */
export function buildDeviceMap(
  topic: CourseTopic,
  files: readonly TopicFile[],
  now: number,
  maxBody = MAX_BODY,
): StudySet | null {
  const name = topicName(topic);
  const read = files
    .map((file) => ({ file, content: readFile(file) }))
    .filter(({ content }) => !isEmpty(content));
  const [first, ...others] = read;
  if (first === undefined) return null;
  const content =
    others.length === 0
      ? withoutOnlyChild(first.content, name)
      : { ...EMPTY, children: branchesOf(read) };
  return toStudySet(topic, { ...content, title: name, isWritten: true }, read.length, now, maxBody);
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
    return { ...withoutOnlyChild(content, title), title, isWritten: true };
  });
}

/** One heading above all others is the title of the file. As a node it would only cost a level. */
function withoutOnlyChild(content: Content, parentTitle: string): Content {
  const [only, ...others] = content.children;
  if (only === undefined || others.length > 0 || only.children.length === 0) return content;
  const isKnown = fold(parentTitle).includes(fold(only.title));
  return {
    paragraphs: [...content.paragraphs, ...(isKnown ? [] : [only.title]), ...only.paragraphs],
    points: only.points,
    children: only.children,
  };
}

interface Branch {
  readonly section: Section;
  children: readonly Branch[];
  /** Sections without a node. Their text goes into the body of this one. */
  hidden: readonly Section[];
}

const branch = (section: Section): Branch => ({ section, children: [], hidden: section.children });
const pointSection = (title: string): Section => ({ ...EMPTY, title, isWritten: false });

/** Gives nodes to one level after another, until there is no room on the map. */
function grow(root: Section): Branch {
  const top = branch(root);
  let level: readonly Branch[] = [top];
  let room = MAX_NODES - 1;
  for (let depth = 2; depth <= MAX_LEVELS; depth += 1) {
    const parents = level.filter(({ hidden }) => hidden.length > 0);
    const breadth = widest(
      parents.map(({ hidden }) => hidden.length),
      room,
    );
    for (const parent of parents) {
      const shown = inGroups(parent.hidden, breadth);
      if (shown === null) continue;
      parent.children = shown.map(branch);
      parent.hidden = [];
      room -= shown.length;
    }
    const lists = level.flatMap((parent) => {
      const points = [...new Set(parent.section.points)];
      // Beside subsections a list shows in full or not at all.
      const isList = points.length > 1 && points.length + parent.children.length <= MAX_CHILDREN;
      const isOnlyList = parent.section.children.length === 0 && points.length > 1;
      return isList || isOnlyList ? [{ parent, points }] : [];
    });
    const length = widest(
      lists.map(({ points }) => points.length),
      room,
    );
    for (const { parent, points } of lists) {
      // Two points of a long list would look like the whole list.
      if (points.length > length && (length < 3 || parent.children.length > 0)) continue;
      const shown = points.slice(0, length).map((point) => branch(pointSection(point)));
      parent.children = [...shown, ...parent.children];
      room -= shown.length;
    }
    level = level.flatMap(({ children }) => children);
  }
  return top;
}

/** The most children for each parent that still leaves room for all parents. */
function widest(families: readonly number[], room: number): number {
  for (let most = MAX_CHILDREN; most > 0; most -= 1) {
    if (families.reduce((sum, size) => sum + Math.min(size, most), 0) <= room) return most;
  }
  return 0;
}

/** Neighbours share a node when there are too many. Null when even that takes too much room. */
function inGroups(sections: readonly Section[], most: number): readonly Section[] | null {
  if (sections.length <= most) return sections;
  if (most < 2) return null;
  const count = Math.min(most, Math.ceil(Math.sqrt(sections.length)));
  return Array.from({ length: count }, (_, index) => {
    const start = Math.floor((index * sections.length) / count);
    const end = Math.floor(((index + 1) * sections.length) / count);
    const members = sections.slice(start, end);
    const [first, last] = [members[0], members.at(-1)];
    if (first === undefined || last === undefined || first === last)
      return first ?? pointSection('');
    const half = Math.floor((MAX_LABEL - 3) / 2);
    const title = `${labelOf(first.title, half)} – ${labelOf(last.title, half)}`;
    return { ...EMPTY, title, isWritten: false, children: members };
  });
}

function labelOf(title: string, max = MAX_LABEL): string {
  const text = title.slice(0, max * 4).replace(/[\s.,;:]{1,5}$/, '');
  return shorten(hasText(text) ? text : title, max);
}

const both = (text: string): LocalizedText => ({ pl: text, en: text });

const SOURCE: SourceRef = {
  type: 'textbook-citation',
  note: "Taken word for word from the student's own file.",
};

function toStudySet(
  topic: CourseTopic,
  root: Section,
  fileCount: number,
  now: number,
  maxBody: number,
): StudySet {
  const nodes: MindMapNode[] = [];
  const topics: Topic[] = [];
  const taken = new Set<string>();
  const add = ({ section, children, hidden }: Branch, parentId: string | null) => {
    const label = parentId === null ? section.title : labelOf(section.title);
    const id = freeId(parentId === null ? 'root' : idOf(label), (other) => taken.has(other));
    taken.add(id);
    const text = textOf(section, hidden, label);
    const hasTopic = text.length > 0;
    nodes.push({ id, label: both(label), parentId, ...(hasTopic ? { topicId: id } : {}) });
    if (hasTopic) {
      topics.push({
        id,
        title: both(label),
        summary: both(summaryOf(text)),
        body: both(bodyOf(text, maxBody)),
        glossaryIds: [],
        sourceRef: SOURCE,
      });
    }
    for (const child of children) add(child, id);
  };
  add(grow(root), null);
  return {
    subject: {
      id: mapSubjectId(topic.id),
      title: both(root.title),
      description: {
        pl: `Mapa powstała z ${fileCount} ${fileCount === 1 ? 'pliku' : 'plików'}.`,
        en: `This map was made from ${fileCount} ${fileCount === 1 ? 'file' : 'files'}.`,
      },
      mindMap: { nodes },
      topics,
      glossary: [],
      exercises: [],
    },
    flashcards: [],
    appliedAt: now,
  };
}

/** Progress is saved by id, so it follows from the label alone. */
function idOf(label: string): string {
  const slug = toSlug(label) || 'part';
  // `freeId` may add a number, and "sk-learn-linear-regression-2" looks like an API key.
  const numbered = `${slug}-2`;
  return redactApiKeys(numbered) === numbered ? slug : slug.replaceAll('-', '');
}

function textOf(
  { title, isWritten, paragraphs }: Section,
  hidden: readonly Section[],
  label: string,
): readonly string[] {
  const own = isWritten && label.endsWith('…') ? [title, ...paragraphs] : paragraphs;
  // One text twice would give two paragraphs on the screen the same key.
  return [...new Set([...own, ...hidden.flatMap(wholeText)])];
}

function wholeText({ title, isWritten, paragraphs, children }: Section): readonly string[] {
  return [...(isWritten ? [title] : []), ...paragraphs, ...children.flatMap(wholeText)];
}

/** The first sentence, or the first items when the text starts with a list. */
function summaryOf(paragraphs: readonly string[]): string {
  const [first = '', ...others] = paragraphs;
  const end = others.findIndex(endsSentence);
  const items = others.slice(0, end === -1 ? MAX_CHILDREN : Math.min(end + 1, MAX_CHILDREN));
  const list = items.map((text) => text.replace(/[,;]$/, '')).join('; ');
  const isList = !endsSentence(first) && end !== 0 && items.length > 0;
  const text = first.endsWith(':') ? `${first} ${list}` : isList ? `${first}; ${list}` : first;
  const start = text.slice(0, MAX_BODY);
  return shorten(start.slice(0, sentenceEnds(start)[0]).trim(), MAX_SUMMARY);
}

/** In a quotation this mark stands for text that was left out. */
const LEFT_OUT = '[…]';

/** Whether the map holds less than the files that it was made from. */
export function leavesTextOut({ madeBy, set }: TopicMap): boolean {
  return madeBy === 'device' && set.subject.topics.some(({ body }) => body.pl.endsWith(LEFT_OUT));
}

function bodyOf(paragraphs: readonly string[], maxBody: number): string {
  const kept: string[] = [];
  let room = maxBody - LEFT_OUT.length;
  for (const paragraph of paragraphs) {
    if (paragraph.length + 2 > room) {
      // Under half a page left, the end of a paragraph is a better place than its middle.
      const max = Math.min(room - 2, paragraph.length);
      if (kept.length === 0 || room > maxBody / 4) {
        kept.push(paragraph.slice(0, cutPlace(paragraph, max)).trim());
      }
      return [...kept, LEFT_OUT].join('\n\n');
    }
    kept.push(paragraph);
    room -= paragraph.length + 2;
  }
  return kept.join('\n\n');
}
