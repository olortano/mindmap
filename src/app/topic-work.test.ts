import { describe, expect, it } from 'vitest';
import { MAX_TOPIC_FILES } from '../domain/course/topic';
import type { ProviderSettings } from '../domain/tutor/provider';
import { sampleSubject } from '../testing/sample-subject';
import { listed, sampleTopic, sampleTopicFile } from '../testing/sample-topics';
import {
  movedTopicIds,
  NO_TOPIC_WORK,
  placeForFile,
  subjectNameProblem,
  type TopicResult,
  type TopicWork,
  type TopicWorkAction,
  updateTopicWork,
} from './topic-work';

const OPENAI: ProviderSettings = { provider: 'openai', model: 'some-model', baseUrl: null };
const run = (actions: readonly TopicWorkAction[], from: TopicWork = NO_TOPIC_WORK) =>
  actions.reduce(updateTopicWork, from);

const reading: TopicWorkAction = { type: 'start', job: { name: 'reading', topicId: 'a' } };
const asking: TopicWorkAction = {
  type: 'start',
  job: { name: 'model', topicId: 'a', provider: OPENAI, finished: 0, total: 1 },
};
const added: TopicResult = { topicId: 'a', type: 'file-added', name: 'wykład.pdf' };
const busy: TopicResult = {
  topicId: 'a',
  type: 'file-refused',
  refusal: { code: 'busy', limit: null },
};

describe('the work on topics', () => {
  it('does one job at a time', () => {
    const first = run([reading]);
    expect(run([asking], first)).toBe(first);
    expect(run([{ type: 'end', result: null }, asking], first).job.name).toBe('model');
  });

  it('reads a file, saves it and says so', () => {
    const saving = run([reading, { type: 'file-read' }]);
    expect(saving.job).toEqual({ name: 'saving', topicId: 'a' });
    expect(run([{ type: 'end', result: added }], saving)).toEqual({
      job: { name: 'idle' },
      result: added,
    });
  });

  it('counts the parts of a map that a model makes, and of nothing else', () => {
    const progress: TopicWorkAction = { type: 'progress', finished: 2, total: 5 };
    expect(run([asking, progress]).job).toMatchObject({ provider: OPENAI, finished: 2, total: 5 });
    expect(run([reading, progress])).toEqual(run([reading]));
    expect(run([progress])).toBe(NO_TOPIC_WORK);
  });

  it('refuses a file that was dropped during a job without ending the job', () => {
    const told = run([asking, { type: 'tell', result: busy }]);
    expect(told).toMatchObject({ job: { name: 'model' }, result: busy });
  });

  it('forgets the last message with the next job and when the student leaves', () => {
    const done = run([reading, { type: 'end', result: added }]);
    expect(run([asking], done).result).toBeNull();
    expect(run([{ type: 'leave' }], done).result).toBeNull();
    expect(run([asking, { type: 'leave' }]).job.name).toBe('model');
  });
});

describe('a file for a topic', () => {
  const named = (count: number) =>
    listed(
      sampleTopic(1, {
        files: Array.from({ length: count }, (_, index) => sampleTopicFile(`${index}.pdf`)),
      }),
    );

  it('is new until the topic is full, and can always replace one of its own', () => {
    expect(placeForFile(named(MAX_TOPIC_FILES - 1), 'nowy.pdf')).toBe('new');
    expect(placeForFile(named(MAX_TOPIC_FILES), 'nowy.pdf')).toBe('too-many-files');
    expect(placeForFile(named(MAX_TOPIC_FILES), '3.pdf')).toBe('replaces');
  });

  it('replaces the file that was saved without the API key in its name', () => {
    const topic = listed(sampleTopic(1, { files: [sampleTopicFile('[REDACTED].pdf')] }));
    expect(placeForFile(topic, 'sk-proj-T3stOnly0Pa1b2c3d4e5f6g7h8.pdf')).toBe('replaces');
  });
});

describe('the name of a new subject', () => {
  const subjects = [
    { title: { pl: 'Łączność  radiowa', en: 'Radio' } },
    { title: sampleSubject().title },
  ];

  it('cannot be blank', () => {
    expect(subjectNameProblem('', subjects)).toBe('blank');
    expect(subjectNameProblem(' \t', subjects)).toBe('blank');
  });

  it('cannot be that of another subject in either language, whatever its case and accents', () => {
    for (const name of ['Łączność radiowa', ' LACZNOSC RADIOWA ', 'radio']) {
      expect(subjectNameProblem(name, subjects)).toBe('taken');
    }
    expect(subjectNameProblem('Radio 2', subjects)).toBeNull();
  });
});

describe('moving a topic', () => {
  const topics = ['a', 'b', 'c'].map((id) => ({ id }));

  it('swaps it with its neighbour', () => {
    expect(movedTopicIds(topics, 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(movedTopicIds(topics, 'b', 1)).toEqual(['a', 'c', 'b']);
  });

  it('has nowhere to go at the ends', () => {
    expect(movedTopicIds(topics, 'a', -1)).toBeNull();
    expect(movedTopicIds(topics, 'c', 1)).toBeNull();
    expect(movedTopicIds(topics, 'x', 1)).toBeNull();
  });
});
