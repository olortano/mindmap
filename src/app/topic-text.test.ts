import { describe, expect, it } from 'vitest';
import type { AiFailureCode } from '../ai/ask-model';
import { MAX_TOPIC_FILES } from '../domain/course/topic';
import { LOCALES } from '../i18n/translate';
import { listed, sampleTopic, sampleTopicFile, sampleTopicMap } from '../testing/sample-topics';
import type { MapFailure } from './topic-map';
import {
  formatText,
  mapFailureText,
  mapMadeText,
  pagesText,
  refusalText,
  resultText,
  topicStatusText,
} from './topic-text';
import type { FileRefusal, TopicResult } from './topic-work';

const NOW = Date.parse('2026-12-23T10:00:00Z');

it('counts the files of a topic and tells about its map', () => {
  const status = (change: Parameters<typeof sampleTopic>[1], locale: 'pl' | 'en' = 'pl') =>
    topicStatusText(listed(sampleTopic(1, change)), locale);
  expect(status({})).toBe('Pliki: 1 · mapa gotowa');
  expect(status({ map: null })).toBe('Pliki: 1 · bez mapy');
  expect(status({ files: [], map: null })).toBe('bez plików');
  const files = [sampleTopicFile(), sampleTopicFile('b.pdf')];
  expect(status({ files })).toBe('Pliki: 2 · zmienione od czasu mapy');
  expect(status({ files }, 'en')).toMatch(/^Files: 2 · /);
});

it('counts slides and pages, but nothing in a text file', () => {
  expect(pagesText({ format: 'pptx', pageCount: 12 }, 'pl')).toBe('Slajdy: 12');
  expect(pagesText({ format: 'pdf', pageCount: 3 }, 'pl')).toBe('Strony: 3');
  for (const format of ['markdown', 'text'] as const) {
    expect(pagesText({ format, pageCount: 1 }, 'pl')).toBeNull();
  }
  expect(
    (['pptx', 'pdf', 'text', 'markdown'] as const).map((format) => formatText({ format })),
  ).toEqual(['.pptx', '.pdf', '.txt', '.md']);
});

describe.each(LOCALES)('in %s', (locale) => {
  it('tells who made a map', () => {
    const map = sampleTopicMap(1, undefined, NOW);
    const [device, model] = (['device', 'model'] as const).map((madeBy) =>
      mapMadeText({ ...map, madeBy }, locale, NOW),
    );
    expect(device).not.toBe(model);
    expect(model).toContain('AI');
    expect(device).not.toMatch(/AI|\{\{/);
  });

  it('every refusal of a file has its own message', () => {
    const refusals: FileRefusal[] = [
      { code: 'unsupported-format', limit: null },
      { code: 'too-large', limit: 50 },
      { code: 'no-text', limit: null },
      { code: 'damaged', limit: null },
      { code: 'scanned', limit: null },
      { code: 'too-many-files', limit: null },
      { code: 'busy', limit: null },
      { code: 'no-topic', limit: null },
    ];
    const texts = refusals.map((refusal) => refusalText(refusal, locale));
    expect(new Set(texts).size).toBe(refusals.length);
    expect(texts.join()).not.toContain('{{');
    expect(texts[5]).toContain(String(MAX_TOPIC_FILES));
  });

  it('a failure says that the map from before is still there, when there is one', () => {
    const codes: AiFailureCode[] = ['offline', 'rejected-key', 'missing-key'];
    const failures: MapFailure[] = [
      { status: 'empty' },
      { status: 'unexpected' },
      { status: 'unusable-reply', problems: [], done: [] },
      ...codes.map((code) => ({ status: 'ai' as const, code, httpStatus: null, done: [] })),
    ];
    const alone = failures.map((failure) => mapFailureText(failure, false, locale));
    expect(new Set(alone).size).toBe(failures.length);
    for (const [index, failure] of failures.entries()) {
      const text = mapFailureText(failure, true, locale);
      expect(text.startsWith(`${alone[index]} `)).toBe(true);
      expect(text).not.toContain('{{');
    }
  });

  it('good news has a message, and what an alert says has none', () => {
    const topicId = 'a';
    const good: TopicResult[] = [
      { topicId, type: 'topic-saved', name: 'Ruch' },
      { topicId: null, type: 'topic-deleted', name: 'Ruch' },
      { topicId, type: 'file-added', name: 'Ruch' },
      { topicId, type: 'file-replaced', name: 'Ruch' },
      { topicId, type: 'file-removed', name: 'Ruch' },
    ];
    for (const result of good) expect(resultText(result, locale)).toContain('Ruch');
    expect(resultText({ topicId, type: 'map-made', madeBy: 'device' }, locale)).not.toBeNull();
    expect(resultText({ topicId, type: 'map-cancelled' }, locale)).not.toBeNull();
    expect(resultText({ topicId, type: 'not-saved', what: 'file' }, locale)).toBeNull();
  });
});
