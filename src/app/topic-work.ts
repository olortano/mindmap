import { type ListedTopic, MAX_TOPIC_FILES, type TopicMap } from '../domain/course/topic';
import type { SourceFailure } from '../domain/kb-intake/source-document';
import type { StudySubject } from '../domain/kb-intake/study-set';
import { fold } from '../domain/knowledge/fold';
import { redactApiKeys } from '../domain/redaction/redact-api-keys';
import type { ProviderSettings } from '../domain/tutor/provider';
import type { MapFailure } from './topic-map';

export type TopicJob =
  | { readonly name: 'idle' }
  | { readonly name: 'reading'; readonly topicId: string }
  /** Null saves a new topic, or a new subject. */
  | { readonly name: 'saving'; readonly topicId: string | null }
  | { readonly name: 'device'; readonly topicId: string }
  | {
      readonly name: 'model';
      readonly topicId: string;
      /** Who gets the text, also when the student chooses another provider meanwhile. */
      readonly provider: ProviderSettings;
      readonly finished: number;
      readonly total: number;
    };

export type FileRefusal =
  | SourceFailure
  /** `busy` and `no-topic` are only for a dropped file, which no button can hold back. */
  | { readonly code: 'too-many-files' | 'busy' | 'no-topic'; readonly limit: null };

/** What the last job ended with. It shows only while its topic is open; null is for any topic. */
export type TopicResult = { readonly topicId: string | null } & (
  | { readonly type: 'topic-saved' | 'topic-deleted'; readonly name: string }
  | {
      readonly type: 'file-added' | 'file-replaced' | 'file-removed';
      readonly name: string;
    }
  | { readonly type: 'map-made'; readonly madeBy: TopicMap['madeBy'] }
  | { readonly type: 'map-cancelled' }
  | { readonly type: 'file-refused'; readonly refusal: FileRefusal }
  | { readonly type: 'map-failed'; readonly failure: MapFailure }
  /** SQLite refused. Nothing has changed. */
  | { readonly type: 'not-saved'; readonly what: 'topic' | 'file' }
);

export interface TopicWork {
  readonly job: TopicJob;
  readonly result: TopicResult | null;
}

export type TopicWorkAction =
  | { readonly type: 'start'; readonly job: Exclude<TopicJob, { readonly name: 'idle' }> }
  /** The text of the file is here and goes to SQLite. */
  | { readonly type: 'file-read' }
  | { readonly type: 'progress'; readonly finished: number; readonly total: number }
  /** Null when there is nothing to say, such as after a closed dialog. */
  | { readonly type: 'end'; readonly result: TopicResult | null }
  /** Says something without a job, also while one runs. */
  | { readonly type: 'tell'; readonly result: TopicResult }
  /** The student left the screen, so what it said is old news. */
  | { readonly type: 'leave' };

export const NO_TOPIC_WORK: TopicWork = { job: { name: 'idle' }, result: null };

export function updateTopicWork(work: TopicWork, action: TopicWorkAction): TopicWork {
  const { job } = work;
  switch (action.type) {
    case 'start':
      return job.name === 'idle' ? { job: action.job, result: null } : work;
    case 'file-read':
      return job.name === 'reading' ? { ...work, job: { ...job, name: 'saving' } } : work;
    case 'progress': {
      const { finished, total } = action;
      return job.name === 'model' ? { ...work, job: { ...job, finished, total } } : work;
    }
    case 'end':
      return { job: NO_TOPIC_WORK.job, result: action.result };
    case 'tell':
      return { ...work, result: action.result };
    case 'leave':
      return work.result === null ? work : { ...work, result: null };
  }
}

/** The name as it will be saved, and whether the topic has a file of that name already. */
export function placeForFile(
  { files }: Pick<ListedTopic, 'files'>,
  fileName: string,
): 'new' | 'replaces' | 'too-many-files' {
  const saved = redactApiKeys(fileName);
  if (files.some(({ name }) => name === saved)) return 'replaces';
  return files.length < MAX_TOPIC_FILES ? 'new' : 'too-many-files';
}

export type SubjectNameProblem = 'blank' | 'taken';

/** A name counts as taken in either language, and without regard to case and Polish letters. */
export function subjectNameProblem(
  name: string,
  subjects: readonly Pick<StudySubject, 'title'>[],
): SubjectNameProblem | null {
  const folded = foldName(name);
  if (folded === '') return 'blank';
  const isTaken = subjects.some(({ title: { pl, en } }) =>
    [pl, en].some((title) => foldName(title) === folded),
  );
  return isTaken ? 'taken' : null;
}

function foldName(name: string): string {
  return fold(name).trim().replace(/\s+/g, ' ');
}

/** The ids after one topic moved by a place, or null when there is no place to move to. */
export function movedTopicIds(
  topics: readonly Pick<ListedTopic, 'id'>[],
  topicId: string,
  by: -1 | 1,
): readonly string[] | null {
  const ids = topics.map(({ id }) => id);
  const from = ids.indexOf(topicId);
  const neighbour = ids[from + by];
  if (from === -1 || neighbour === undefined) return null;
  return ids.map((id) => (id === topicId ? neighbour : id === neighbour ? topicId : id));
}
