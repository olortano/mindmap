import type { AiEnvironment } from '../ai/ask-model';
import type { DistillProgress } from '../ai/distill';
import { mapTopic } from '../ai/map-topic';
import { buildDeviceMap } from '../domain/course/device-map';
import { toModelMap } from '../domain/course/model-map';
import type { CourseTopic, TopicFile, TopicMap } from '../domain/course/topic';
import type { StudySet } from '../domain/kb-intake/study-set';
import type { ProviderSettings } from '../domain/tutor/provider';
import { readTopicFiles, saveTopicMap } from '../storage/course-topics';
import type { LocalDatabase } from '../storage/database';
import type { StopReason } from './intake-run';

/** Whatever it is, the map from before is still there. `empty` files hold nothing to read. */
export type MapFailure = StopReason | { readonly status: 'empty' };

export type MapResult = { readonly status: 'made' } | MapFailure;

export interface MapRequest {
  readonly database: LocalDatabase;
  readonly topic: CourseTopic;
  readonly now: () => number;
}

/** Headings and points of the files. It is given no provider, no key and no way to send anything. */
export async function makeDeviceMap({ database, topic, now }: MapRequest): Promise<MapResult> {
  const files = await readTopicFiles(database, topic.id);
  const set = buildDeviceMap(topic, files, now());
  if (set === null) return { status: 'empty' };
  await saveTopicMap(database, topic.id, mapOf('device', files, set));
  return { status: 'made' };
}

export interface ModelMapRequest extends MapRequest {
  readonly settings: ProviderSettings;
  readonly signal: AbortSignal;
  readonly onProgress: (progress: DistillProgress) => void;
}

/**
 * Sends the text of the files to the provider in `settings`, so only a click on its own button may
 * lead here. A failure does not fall back to the map from the device: the student decides.
 */
export async function makeModelMap(
  { database, topic, now, settings, signal, onProgress }: ModelMapRequest,
  environment: AiEnvironment,
): Promise<MapResult> {
  const files = await readTopicFiles(database, topic.id);
  const result = await mapTopic({ settings, files, signal, onProgress }, environment);
  if (result.status === 'empty') return result;
  // Another attempt starts from the files as they are then, so nothing of this one is kept.
  if (result.status !== 'ok') return { ...result, done: [] };
  if (signal.aborted) return { status: 'ai', code: 'cancelled', httpStatus: null, done: [] };
  const set = toModelMap(topic, result.content, now());
  await saveTopicMap(database, topic.id, mapOf('model', files, set));
  return { status: 'made' };
}

function mapOf(madeBy: TopicMap['madeBy'], files: readonly TopicFile[], set: StudySet): TopicMap {
  return { madeBy, sources: files.map(({ name, addedAt }) => ({ name, addedAt })), set };
}
