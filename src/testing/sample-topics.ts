import {
  type ListedTopic,
  mapSubjectId,
  type TopicFile,
  type TopicMap,
  type TopicRecord,
} from '../domain/course/topic';
import { sampleStudySet } from './sample-study-set';

/** The last digit tells the topics apart. */
export const topicId = (digit: number) => `7d1f0a6c-3b52-4e8f-9a04-c6e2d5b8173${digit}`;

export function sampleTopicFile(name = 'wykład 3.pptx', addedAt = 200): TopicFile {
  return {
    name,
    format: 'pptx',
    pages: [
      { number: 1, text: 'Prędkość to "droga" / czas.\n\n½ x² 🚀' },
      { number: 3, text: '' },
    ],
    addedAt,
  };
}

export function sampleTopicMap(
  digit: number,
  files: readonly TopicFile[] = [sampleTopicFile()],
  madeAt = 200,
): TopicMap {
  return {
    madeBy: 'device',
    sources: files.map(({ name, addedAt }) => ({ name, addedAt })),
    set: sampleStudySet(mapSubjectId(topicId(digit)), madeAt),
  };
}

/** A topic with one file, and a map made from it. */
export function sampleTopic(digit = 1, change: Partial<TopicRecord> = {}): TopicRecord {
  return {
    id: topicId(digit),
    subjectId: 'physics',
    label: `Wykład ${digit}`,
    title: 'Ruch jednostajny',
    position: digit,
    updatedAt: 200,
    files: [sampleTopicFile()],
    map: sampleTopicMap(digit),
    ...change,
  };
}

/** The topic the way a list shows it. */
export function listed({ files, ...topic }: TopicRecord): ListedTopic {
  return {
    ...topic,
    files: files.map(({ pages, ...file }) => ({ ...file, pageCount: pages.length })),
  };
}
