import type { AiEnvironment } from '../ai/ask-model';
import { chunkCharacters, type DistillProgress, distill } from '../ai/distill';
import { buildDeviceMap } from '../domain/course/device-map';
import { materialOf } from '../domain/course/material';
import { toModelMap } from '../domain/course/model-map';
import type { CourseTopic, TopicFile, TopicMap } from '../domain/course/topic';
import { chunkDocument } from '../domain/kb-intake/chunks';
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
  const chunks = chunkDocument(materialOf(files), chunkCharacters(settings));
  if (chunks.length === 0) return { status: 'empty' };
  // The id of the map follows from the topic, so the one that `distill` finds does not matter.
  const result = await distill(
    { settings, chunks, takenSubjectIds: [], signal, onProgress },
    environment,
  );
  // Its finished chunks go too: another attempt starts from the files as they are then.
  if (result.status === 'ai' || result.status === 'unusable-reply') return { ...result, done: [] };
  if (signal.aborted) return { status: 'ai', code: 'cancelled', httpStatus: null, done: [] };
  const set = toModelMap(topic, result.set, now());
  if (set === null) return { status: 'unusable-reply', problems: [], done: [] };
  await saveTopicMap(database, topic.id, mapOf('model', files, set));
  return { status: 'made' };
}

function mapOf(madeBy: TopicMap['madeBy'], files: readonly TopicFile[], set: StudySet): TopicMap {
  return { madeBy, sources: files.map(({ name, addedAt }) => ({ name, addedAt })), set };
}
