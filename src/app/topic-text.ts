import {
  type ListedTopic,
  MAX_TOPIC_FILES,
  type TopicFileInfo,
  type TopicMap,
  topicStatus,
} from '../domain/course/topic';
import { type Locale, translate } from '../i18n/translate';
import { distillFailureText, sourceFailureText } from './intake-text';
import type { MapFailure } from './topic-map';
import type { FileRefusal, TopicResult } from './topic-work';
import { formatWhen } from './when';

export const STATUS_GLYPHS = {
  'no-files': '○',
  'no-map': '◇',
  outdated: '▲',
  ready: '✓',
} as const;

/** "Pliki: 3 · mapa gotowa". */
export function topicStatusText(topic: ListedTopic, locale: Locale): string {
  const status = topicStatus(topic);
  const text = translate(locale, `topics.status.${status}`);
  if (status === 'no-files') return text;
  return `${translate(locale, 'topics.status.count', { count: topic.files.length })} · ${text}`;
}

const FORMATS = { pdf: 'PDF', pptx: 'PPTX', markdown: 'MD', text: 'TXT' } as const;

export function formatText({ format }: Pick<TopicFileInfo, 'format'>): string {
  return FORMATS[format];
}

/** Null for a text file, which has no pages to count. */
export function pagesText(
  { format, pageCount: count }: Pick<TopicFileInfo, 'format' | 'pageCount'>,
  locale: Locale,
): string | null {
  if (format === 'pptx') return translate(locale, 'intake.source.slides', { count });
  return format === 'pdf' ? translate(locale, 'intake.source.pages', { count }) : null;
}

export function mapMadeText({ madeBy, set }: TopicMap, locale: Locale, now: number): string {
  const when = formatWhen(locale, set.appliedAt, now);
  return translate(locale, `topics.map.made.${madeBy}`, { when });
}

export function refusalText(refusal: FileRefusal, locale: Locale): string {
  switch (refusal.code) {
    case 'too-many-files':
      return translate(locale, 'topics.refusal.too-many-files', { limit: MAX_TOPIC_FILES });
    case 'busy':
    case 'no-topic':
      return translate(locale, `topics.refusal.${refusal.code}`);
    default:
      return sourceFailureText(refusal, locale);
  }
}

export function mapFailureText(failure: MapFailure, hasMap: boolean, locale: Locale): string {
  const text =
    failure.status === 'empty' || failure.status === 'unexpected'
      ? translate(locale, `topics.map.failure.${failure.status}`)
      : distillFailureText(failure, locale);
  return hasMap ? `${text} ${translate(locale, 'topics.map.kept')}` : text;
}

/** What went well. Null for what an alert says instead. */
export function resultText(result: TopicResult, locale: Locale): string | null {
  switch (result.type) {
    case 'topic-saved':
    case 'topic-deleted':
    case 'file-added':
    case 'file-replaced':
    case 'file-removed':
      return translate(locale, `topics.message.${result.type}`, { name: result.name });
    case 'map-made':
    case 'map-cancelled':
      return translate(locale, `topics.message.${result.type}`);
    case 'file-refused':
    case 'map-failed':
    case 'not-saved':
      return null;
  }
}
