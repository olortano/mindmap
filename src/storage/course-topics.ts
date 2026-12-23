import {
  courseTopic,
  listedTopic,
  topicFile,
  topicMap,
  topicRecord,
} from '../domain/course/decode-topic';
import type {
  CourseTopic,
  ListedTopic,
  TopicFile,
  TopicMap,
  TopicRecord,
} from '../domain/course/topic';
import { copyKnownFields, type Decoder, decode } from '../domain/decoding/decoder';
import { parseJson } from '../domain/decoding/json';
import { redactApiKeys } from '../domain/redaction/redact-api-keys';
import type { LocalDatabase } from './database';
import { describeStored } from './study-sets';

interface TopicRow {
  readonly id: string;
  readonly subject_id: string;
  readonly label: string;
  readonly title: string;
  readonly position: number;
  readonly updated_at: number;
}

interface FileInfoRow {
  readonly topic_id: string;
  readonly name: string;
  readonly format: string;
  readonly page_count: number;
  readonly added_at: number;
}

interface FileRow extends Omit<FileInfoRow, 'page_count'> {
  readonly pages: string;
}

interface MapRow {
  readonly topic_id: string;
  readonly made_by: string;
  readonly sources: string;
  readonly subject: string;
  readonly flashcards: string;
  readonly made_at: number;
}

const FILE_ORDER = 'ORDER BY added_at, name';

// An UPDATE keeps the row. INSERT OR REPLACE would delete a topic first, and its files with it.
const UPSERT_TOPIC = `
  INSERT INTO course_topics (id, subject_id, label, title, position, updated_at)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT (id) DO UPDATE SET
    subject_id = excluded.subject_id,
    label = excluded.label,
    title = excluded.title,
    position = excluded.position,
    updated_at = excluded.updated_at`;

const UPSERT_FILE = `
  INSERT INTO topic_files (topic_id, name, format, pages, added_at) VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (topic_id, name) DO UPDATE SET
    format = excluded.format,
    pages = excluded.pages,
    added_at = excluded.added_at`;

const UPSERT_MAP = `
  INSERT INTO topic_maps (topic_id, made_by, sources, subject, flashcards, made_at)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT (topic_id) DO UPDATE SET
    made_by = excluded.made_by,
    sources = excluded.sources,
    subject = excluded.subject,
    flashcards = excluded.flashcards,
    made_at = excluded.made_at`;

/** SQLite counts the pages, so the text of the files stays where it is. */
export async function readTopics(database: LocalDatabase): Promise<readonly ListedTopic[]> {
  const files = await database.select<FileInfoRow[]>(
    `SELECT topic_id, name, format, json_array_length(pages) AS page_count, added_at
    FROM topic_files ${FILE_ORDER}`,
  );
  return readWithFiles(database, listedTopic, files, ({ name, format, page_count, added_at }) => ({
    name,
    format,
    pageCount: page_count,
    addedAt: added_at,
  }));
}

/** With the text of every file, for an export. */
export async function readTopicRecords(database: LocalDatabase): Promise<readonly TopicRecord[]> {
  const files = await database.select<FileRow[]>(`SELECT * FROM topic_files ${FILE_ORDER}`);
  return readWithFiles(database, topicRecord, files, toFile);
}

export async function readTopicFiles(
  database: LocalDatabase,
  topicId: string,
): Promise<readonly TopicFile[]> {
  const rows = await database.select<FileRow[]>(
    `SELECT * FROM topic_files WHERE topic_id = ? ${FILE_ORDER}`,
    [topicId],
  );
  return rows.map((row) => stored(topicFile, toFile(row)));
}

export async function saveTopic(database: LocalDatabase, topic: CourseTopic): Promise<void> {
  await database.execute(UPSERT_TOPIC, topicValues(copyKnownFields(courseTopic, topic)));
}

/** Gives the topics of a subject the order of `ids`. Topics that are not in it stay as they are. */
export async function orderTopics(
  database: LocalDatabase,
  subjectId: string,
  ids: readonly string[],
  now: number,
): Promise<void> {
  await database.execute(
    `UPDATE course_topics SET position = place.key, updated_at = ?
    FROM json_each(?) AS place
    WHERE course_topics.id = place.value AND course_topics.subject_id = ?`,
    [now, JSON.stringify(ids), subjectId],
  );
}

/** Its files and its map go with it. The progress on the map stays. */
export async function deleteTopic(database: LocalDatabase, id: string): Promise<void> {
  await database.execute('DELETE FROM course_topics WHERE id = ?', [id]);
}

/** Replaces the file of the topic with the same name. */
export async function saveTopicFile(
  database: LocalDatabase,
  topicId: string,
  file: TopicFile,
): Promise<void> {
  await database.execute(UPSERT_FILE, fileValues(topicId, copyKnownFields(topicFile, file)));
}

export async function deleteTopicFile(
  database: LocalDatabase,
  topicId: string,
  name: string,
): Promise<void> {
  // The name was saved without an API key.
  await database.execute('DELETE FROM topic_files WHERE topic_id = ? AND name = ?', [
    topicId,
    redactApiKeys(name),
  ]);
}

/** Replaces the map of the topic. The progress on its cards stays. */
export async function saveTopicMap(
  database: LocalDatabase,
  topicId: string,
  map: TopicMap,
): Promise<void> {
  await database.execute(UPSERT_MAP, mapValues(topicId, copyKnownFields(topicMap(topicId), map)));
}

/** The later topic, the later file of each name and the later map win. Nothing here is deleted. */
export async function importTopic(database: LocalDatabase, record: TopicRecord): Promise<void> {
  const topic = copyKnownFields(topicRecord, record);
  await database.execute(
    `${UPSERT_TOPIC} WHERE excluded.updated_at > course_topics.updated_at`,
    topicValues(topic),
  );
  for (const file of topic.files) {
    await database.execute(
      `${UPSERT_FILE} WHERE excluded.added_at > topic_files.added_at`,
      fileValues(topic.id, file),
    );
  }
  if (topic.map === null) return;
  await database.execute(
    `${UPSERT_MAP} WHERE excluded.made_at > topic_maps.made_at`,
    mapValues(topic.id, topic.map),
  );
}

async function readWithFiles<T, Row extends { readonly topic_id: string }>(
  database: LocalDatabase,
  decoder: Decoder<T>,
  files: readonly Row[],
  toFields: (row: Row) => object,
): Promise<readonly T[]> {
  const topics = await database.select<TopicRow[]>(
    'SELECT * FROM course_topics ORDER BY subject_id, position, id',
  );
  const maps = await database.select<MapRow[]>('SELECT * FROM topic_maps');
  return topics.map(({ id, subject_id, label, title, position, updated_at }) => {
    const map = maps.find(({ topic_id }) => topic_id === id);
    return stored(decoder, {
      id,
      subjectId: subject_id,
      label,
      title,
      position,
      updatedAt: updated_at,
      files: files.filter(({ topic_id }) => topic_id === id).map(toFields),
      map: map === undefined ? null : toMap(map),
    });
  });
}

function stored<T>(decoder: Decoder<T>, fields: object): T {
  const result = decode(decoder, fields);
  if (result.ok) return result.value;
  throw new RangeError(`SQLite holds a broken topic: ${describeStored(result.problems)}`);
}

function toFile({ name, format, pages, added_at }: FileRow) {
  return { name, format, pages: parseJson(pages), addedAt: added_at };
}

function toMap({ made_by, sources, subject, flashcards, made_at }: MapRow) {
  return {
    madeBy: made_by,
    sources: parseJson(sources),
    set: {
      subject: parseJson(subject),
      flashcards: parseJson(flashcards),
      appliedAt: made_at,
    },
  };
}

function topicValues({ id, subjectId, label, title, position, updatedAt }: CourseTopic) {
  return [id, subjectId, label, title, position, updatedAt];
}

function fileValues(topicId: string, { name, format, pages, addedAt }: TopicFile) {
  return [topicId, name, format, JSON.stringify(pages), addedAt];
}

function mapValues(topicId: string, { madeBy, sources, set }: TopicMap) {
  const { subject, flashcards, appliedAt } = set;
  const json = [sources, subject, flashcards].map((value) => JSON.stringify(value));
  return [topicId, madeBy, ...json, appliedAt];
}
