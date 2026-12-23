import type { SourceDocument, SourcePage } from '../kb-intake/source-document';
import type { StudySet } from '../kb-intake/study-set';

export const MAX_LABEL_LENGTH = 40;
export const MAX_TITLE_LENGTH = 120;
/** A limit of the form only: an import may join more than this in one topic. */
export const MAX_TOPIC_FILES = 10;

/** One class of a subject, such as a lecture. Not a `Topic`, which is a text of a knowledge base. */
export interface CourseTopic {
  readonly id: string;
  /** Any subject in the app. It may be missing, because a knowledge base can drop a subject. */
  readonly subjectId: string;
  /** The number or name of the class, such as "Wykład 3". Empty when the student gave none. */
  readonly label: string;
  readonly title: string;
  /** From 0. Two topics may share one after an import, and the id decides then. */
  readonly position: number;
  /** Epoch milliseconds. */
  readonly updatedAt: number;
}

/** The text of a file, never its bytes. The name is unique in a topic. */
export interface TopicFile {
  readonly name: string;
  readonly format: Exclude<SourceDocument['format'], 'transcript'>;
  readonly pages: readonly SourcePage[];
  /** Epoch milliseconds. */
  readonly addedAt: number;
}

/** What a list shows about a file. The text stays in the database until a map is made. */
export interface TopicFileInfo extends Omit<TopicFile, 'pages'> {
  readonly pageCount: number;
}

export interface TopicMap {
  readonly madeBy: 'device' | 'model';
  readonly sources: readonly Pick<TopicFile, 'name' | 'addedAt'>[];
  /** Its subject has the id from `mapSubjectId`. `appliedAt` is when the map was made. */
  readonly set: StudySet;
}

/** With the text of every file, as in an export. */
export interface TopicRecord extends CourseTopic {
  readonly files: readonly TopicFile[];
  readonly map: TopicMap | null;
}

export interface ListedTopic extends CourseTopic {
  readonly files: readonly TopicFileInfo[];
  readonly map: TopicMap | null;
}

/** `outdated` means that the files are not the ones that the map was made from. */
export type TopicStatus = 'no-files' | 'no-map' | 'outdated' | 'ready';

/** Progress, attempts and conversations about a map are saved under this id. */
export function mapSubjectId(topicId: string): string {
  return `topic-${topicId}`;
}

export function topicName({ label, title }: Pick<CourseTopic, 'label' | 'title'>): string {
  return label === '' ? title : `${label} · ${title}`;
}

export interface SubjectFile {
  readonly topic: ListedTopic;
  readonly file: TopicFileInfo;
}

/** Every file of the topics of a subject, in the order of the topics. */
export function subjectFiles(topics: readonly ListedTopic[]): readonly SubjectFile[] {
  return topics.flatMap((topic) => topic.files.map((file) => ({ topic, file })));
}

/** Without files there is nothing to make a map from, even when an earlier map is still here. */
export function topicStatus({ files, map }: ListedTopic): TopicStatus {
  if (files.length === 0) return 'no-files';
  if (map === null) return 'no-map';
  const sources = new Set(map.sources.map(versionKey));
  const isSame =
    sources.size === files.length && files.every((file) => sources.has(versionKey(file)));
  return isSame ? 'ready' : 'outdated';
}

function versionKey({ name, addedAt }: Pick<TopicFile, 'name' | 'addedAt'>): string {
  return `${addedAt} ${name}`;
}
