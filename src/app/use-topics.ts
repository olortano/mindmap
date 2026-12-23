import { useEffect, useReducer, useRef } from 'react';
import { newSubject } from '../domain/course/new-subject';
import type { CourseTopic, ListedTopic, TopicMap } from '../domain/course/topic';
import {
  readExtraction,
  readExtractionFailure,
  type SourceResult,
} from '../domain/kb-intake/source-document';
import { isOnDevice, type ProviderSettings } from '../domain/tutor/provider';
import { extractDocument } from '../files/extract-document';
import { translate } from '../i18n/translate';
import { getApiKey } from '../secrets/keychain';
import {
  deleteTopic,
  deleteTopicFile,
  orderTopics,
  readTopics,
  saveTopic,
  saveTopicFile,
} from '../storage/course-topics';
import type { LocalDatabase } from '../storage/database';
import { saveNewSubject } from '../storage/subjects';
import { type AppAction, type AppState, type TopicsPanel, topicsOf } from './app-state';
import { takenSubjectIds } from './intake-session';
import { isCancelled } from './intake-text';
import { useOnline } from './online';
import { readSavedData } from './session';
import { type MapResult, makeDeviceMap, makeModelMap } from './topic-map';
import {
  type FileRefusal,
  movedTopicIds,
  NO_TOPIC_WORK,
  placeForFile,
  subjectNameProblem,
  type TopicJob,
  type TopicResult,
  type TopicWork,
  updateTopicWork,
} from './topic-work';
import type { DroppedFile } from './use-dropped-file';

export interface TopicFields {
  readonly label: string;
  readonly title: string;
}

/** Each of these does nothing while a job runs, and the controls say so with `aria-disabled`. */
export interface TopicControls {
  readonly work: TopicWork;
  readonly provider: ProviderSettings | null;
  readonly isOnline: boolean;
  readonly createSubject: (name: string) => void;
  readonly openPanel: (panel: TopicsPanel) => void;
  /** Null adds a topic at the end of the list. The title must not be blank. */
  readonly saveTopic: (topic: ListedTopic | null, fields: TopicFields) => void;
  readonly moveTopic: (topic: ListedTopic, by: -1 | 1) => void;
  readonly deleteTopic: (topic: ListedTopic) => void;
  readonly chooseFile: (topic: ListedTopic) => void;
  readonly receiveDrop: (file: DroppedFile) => void;
  readonly removeFile: (topic: ListedTopic, name: string) => void;
  /** Asks first when the topic has a map, unless the student has just said yes. */
  readonly makeMap: (topic: ListedTopic, madeBy: TopicMap['madeBy'], isConfirmed?: boolean) => void;
  readonly cancelMap: () => void;
}

/** The I/O of the topics. It lives in `App`, so a map goes on while other screens show. */
export function useTopics(state: AppState, dispatch: (action: AppAction) => void): TopicControls {
  const ready = state.status === 'ready' ? state : null;
  const provider = ready?.session.saved.tutor.provider ?? null;
  const isOnline = useOnline();
  const [work, act] = useReducer(updateTopicWork, NO_TOPIC_WORK);
  // A double click comes before the first click has rendered.
  const isBusy = useRef(false);
  const making = useRef<AbortController | null>(null);

  const screen = ready?.screen.name;
  useEffect(() => {
    if (screen !== 'topics' && screen !== 'new-subject') return;
    return () => act({ type: 'leave' });
  }, [screen]);

  /** One job at a time. `ifFailed` is what the student reads when SQLite or the app fails. */
  function run(
    job: Exclude<TopicJob, { readonly name: 'idle' }>,
    ifFailed: TopicResult,
    work: (database: LocalDatabase) => Promise<TopicResult | null>,
  ): void {
    if (ready === null || isBusy.current) return;
    isBusy.current = true;
    act({ type: 'start', job });
    void work(ready.session.database)
      .catch((): TopicResult => {
        // The error can quote a file, so the log gets none of it.
        console.error('Changing the topics failed');
        return ifFailed;
      })
      .then((result) => {
        isBusy.current = false;
        act({ type: 'end', result });
      });
  }

  /** What was written can differ from what was asked for: an API key in a name is taken out. */
  async function readAgain(database: LocalDatabase): Promise<readonly ListedTopic[]> {
    const topics = await readTopics(database);
    dispatch({ type: 'topics-changed', topics });
    return topics;
  }

  const topicNotSaved = (topicId: string | null): TopicResult => ({
    topicId,
    type: 'not-saved',
    what: 'topic',
  });

  function createSubject(name: string) {
    if (ready === null || subjectNameProblem(name, ready.session.saved.subjects) !== null) return;
    const description = {
      pl: translate('pl', 'newSubject.description'),
      en: translate('en', 'newSubject.description'),
    };
    const subject = newSubject(name, description, takenSubjectIds(ready.session.saved));
    run({ name: 'saving', topicId: null }, topicNotSaved(null), async (database) => {
      await saveNewSubject(database, subject);
      const saved = await readSavedData(database);
      dispatch({ type: 'subject-created', saved, subjectId: subject.id });
      return null;
    });
  }

  function save(topic: ListedTopic | null, { label, title }: TopicFields) {
    if (ready === null || ready.learning === null) return;
    const last = topicsOf(ready).at(-1);
    const next: CourseTopic = {
      id: topic?.id ?? crypto.randomUUID(),
      subjectId: topic?.subjectId ?? ready.learning.subject.id,
      position: topic?.position ?? (last === undefined ? 0 : last.position + 1),
      label: label.trim(),
      title: title.trim(),
      updatedAt: Date.now(),
    };
    const topicId = topic?.id ?? null;
    run({ name: 'saving', topicId }, topicNotSaved(topicId), async (database) => {
      await saveTopic(database, next);
      const topics = await readAgain(database);
      dispatch({ type: 'open-topic', topicId: next.id });
      const saved = topics.find(({ id }) => id === next.id);
      return { topicId: next.id, type: 'topic-saved', name: saved?.title ?? '' };
    });
  }

  function move(topic: ListedTopic, by: -1 | 1) {
    const ids = ready && movedTopicIds(topicsOf(ready), topic.id, by);
    if (ids === null) return;
    run({ name: 'saving', topicId: topic.id }, topicNotSaved(topic.id), async (database) => {
      await orderTopics(database, topic.subjectId, ids, Date.now());
      await readAgain(database);
      return null;
    });
  }

  function remove(topic: ListedTopic) {
    run({ name: 'saving', topicId: topic.id }, topicNotSaved(topic.id), async (database) => {
      await deleteTopic(database, topic.id);
      await readAgain(database);
      return { topicId: null, type: 'topic-deleted', name: topic.title };
    });
  }

  const fileNotSaved = ({ id }: ListedTopic): TopicResult => ({
    topicId: id,
    type: 'not-saved',
    what: 'file',
  });
  const refused = (topicId: string | null, refusal: FileRefusal): TopicResult => ({
    topicId,
    type: 'file-refused',
    refusal,
  });

  async function addFile(
    database: LocalDatabase,
    topic: ListedTopic,
    source: SourceResult | null,
  ): Promise<TopicResult | null> {
    if (source === null) return null;
    if (!source.ok) return refused(topic.id, source.failure);
    const { name, format, pages } = source.document;
    if (format === 'transcript') return refused(topic.id, { code: 'unreadable', limit: null });
    const place = placeForFile(topic, name);
    if (place === 'too-many-files') return refused(topic.id, { code: place, limit: null });
    act({ type: 'file-read' });
    const addedAt = Date.now();
    await saveTopicFile(database, topic.id, { name, format, pages, addedAt });
    const { files = [] } = (await readAgain(database)).find(({ id }) => id === topic.id) ?? {};
    return {
      topicId: topic.id,
      type: place === 'replaces' ? 'file-replaced' : 'file-added',
      name: files.find((file) => file.addedAt === addedAt)?.name ?? '',
    };
  }

  function chooseFile(topic: ListedTopic) {
    run({ name: 'reading', topicId: topic.id }, fileNotSaved(topic), async (database) => {
      const source = await extractDocument().then(readExtraction, refusedBy);
      return addFile(database, topic, source);
    });
  }

  function receiveDrop(file: DroppedFile) {
    if (ready === null) return;
    const { screen } = ready;
    const openId = screen.name === 'topics' ? screen.openId : null;
    const topic = topicsOf(ready).find(({ id }) => id === openId);
    const tell = (result: TopicResult) => act({ type: 'tell', result });
    if (topic === undefined) return tell(refused(null, { code: 'no-topic', limit: null }));
    if (isBusy.current) return tell(refused(topic.id, { code: 'busy', limit: null }));
    run({ name: 'reading', topicId: topic.id }, fileNotSaved(topic), (database) =>
      addFile(database, topic, file.ok ? readExtraction(file.data) : refusedBy(file.error)),
    );
  }

  function removeFile(topic: ListedTopic, name: string) {
    run({ name: 'saving', topicId: topic.id }, fileNotSaved(topic), async (database) => {
      await deleteTopicFile(database, topic.id, name);
      await readAgain(database);
      return { topicId: topic.id, type: 'file-removed', name };
    });
  }

  function openPanel(panel: TopicsPanel) {
    if (!isBusy.current) dispatch({ type: 'topics-panel', panel });
  }

  function makeMap(topic: ListedTopic, madeBy: TopicMap['madeBy'], isConfirmed = false) {
    if (isBusy.current || topic.files.length === 0) return;
    if (madeBy === 'model' && (provider === null || (!isOnline && !isOnDevice(provider)))) return;
    if (topic.map !== null && !isConfirmed) {
      return openPanel({ type: 'confirm', question: 'replace-map', madeBy });
    }
    if (isConfirmed) dispatch({ type: 'topics-panel', panel: null });
    const topicId = topic.id;
    const failed: TopicResult = { topicId, type: 'map-failed', failure: { status: 'unexpected' } };
    const finish = async (database: LocalDatabase, result: MapResult): Promise<TopicResult> => {
      if (result.status === 'made') {
        await readAgain(database);
        return { topicId, type: 'map-made', madeBy };
      }
      if (result.status !== 'empty' && isCancelled(result))
        return { topicId, type: 'map-cancelled' };
      return { topicId, type: 'map-failed', failure: result };
    };
    if (madeBy === 'device') {
      return run({ name: 'device', topicId }, failed, async (database) =>
        finish(database, await makeDeviceMap({ database, topic, now: Date.now })),
      );
    }
    if (provider === null) return;
    const controller = new AbortController();
    making.current = controller;
    run({ name: 'model', topicId, provider, finished: 0, total: 1 }, failed, async (database) => {
      const result = await makeModelMap(
        {
          database,
          topic,
          now: Date.now,
          settings: provider,
          signal: controller.signal,
          onProgress: (progress) => act({ type: 'progress', ...progress }),
        },
        { readKey: getApiKey, isOnline: () => navigator.onLine },
      );
      return finish(database, result);
    });
  }

  return {
    work,
    provider,
    isOnline,
    createSubject,
    openPanel,
    saveTopic: save,
    moveTopic: move,
    deleteTopic: remove,
    chooseFile,
    receiveDrop,
    removeFile,
    makeMap,
    cancelMap: () => making.current?.abort(),
  };
}

const refusedBy = (error: unknown): SourceResult => ({
  ok: false,
  failure: readExtractionFailure(error),
});
