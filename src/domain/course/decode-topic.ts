import {
  type Decoder,
  integer,
  list,
  nullable,
  object,
  oneOf,
  type Problem,
  refine,
  string,
} from '../decoding/decoder';
import { studySet } from '../kb-intake/decode-study-set';
import { sourcePages } from '../kb-intake/source-document';
import { slug } from '../knowledge/decode-subject';
import { withoutApiKeys } from '../redaction/redact-api-keys';
import { timestamp, UUID } from '../snapshot/fields';
import {
  type CourseTopic,
  type ListedTopic,
  MAX_LABEL_LENGTH,
  MAX_TITLE_LENGTH,
  mapSubjectId,
  type TopicFile,
  type TopicFileInfo,
  type TopicMap,
  type TopicRecord,
} from './topic';

// These rules are never looser than 0010_course_topics.sql, or an import would stop halfway.

const count = (min: number) => integer((value) => value >= min && value <= Number.MAX_SAFE_INTEGER);
const fileName = string(/\S/);

const topicFields = {
  id: string(new RegExp(`^${UUID}`)),
  subjectId: slug,
  label: string({ test: (text) => text.length <= MAX_LABEL_LENGTH }),
  title: string({ test: (text) => /\S/.test(text) && text.length <= MAX_TITLE_LENGTH }),
  position: count(0),
  updatedAt: timestamp,
};

const format = oneOf(['pdf', 'pptx', 'markdown', 'text']);
const file = object<TopicFile>({ name: fileName, format, pages: sourcePages, addedAt: timestamp });
const fileInfo = object<TopicFileInfo>({
  name: fileName,
  format,
  pageCount: count(1),
  addedAt: timestamp,
});

const map = object<TopicMap>({
  madeBy: oneOf(['device', 'model']),
  sources: list(object<TopicMap['sources'][number]>({ name: fileName, addedAt: timestamp }), {
    uniqueBy: ['name'],
  }),
  set: studySet,
});

export const courseTopic = redacted(object<CourseTopic>(topicFields));
export const topicFile = redacted(file);

/** Each topic has its own decoder, because the id of a map follows from the topic. */
export const topicMap = (topicId: string) =>
  redacted(refine(map, ({ set }) => checkMapId(topicId, set.subject.id, 'set.subject.id')));

export const topicRecord = redacted(
  withOwnMap(
    object<TopicRecord>({
      ...topicFields,
      files: list(file, { uniqueBy: ['name'] }),
      map: nullable(map),
    }),
  ),
);

export const listedTopic = redacted(
  withOwnMap(
    object<ListedTopic>({
      ...topicFields,
      files: list(fileInfo, { uniqueBy: ['name'] }),
      map: nullable(map),
    }),
  ),
);

/** Takes API keys out of the texts first. An id with a key in it is then no id any more. */
function redacted<T>(decoder: Decoder<T>): Decoder<T> {
  return (value, path, problems) => decoder(withoutApiKeys(value), path, problems);
}

function withOwnMap<T extends Pick<TopicRecord, 'id' | 'map'>>(decoder: Decoder<T>): Decoder<T> {
  return refine(decoder, ({ id, map }) =>
    map === null ? [] : checkMapId(id, map.set.subject.id, 'map.set.subject.id'),
  );
}

function checkMapId(topicId: string, subjectId: string, path: string): Problem[] {
  return subjectId === mapSubjectId(topicId) ? [] : [{ path, code: 'out-of-range' }];
}
