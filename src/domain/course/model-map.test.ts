import { describe, expect, it } from 'vitest';
import { appealReply, elasticityExercise, elasticityReply } from '../../testing/sample-study-set';
import { decode } from '../decoding/decoder';
import { buildStudySet } from '../kb-intake/build-study-set';
import { checkStudySet } from '../kb-intake/check-study-set';
import { studySet } from '../kb-intake/decode-study-set';
import type { ChunkContent } from '../kb-intake/reply';
import type { StudySetContent } from '../kb-intake/study-set';
import { toModelMap } from './model-map';
import type { CourseTopic } from './topic';

const topic: CourseTopic = {
  id: '3f0c8a52-1111-4222-8333-444455556666',
  subjectId: 'economics',
  label: 'Wykład 3',
  title: 'Elastyczność, dr Anna Nowak',
  position: 0,
  updatedAt: 1,
};
const NOW = 1_767_225_600_000;
const build = (content: ChunkContent): StudySetContent =>
  buildStudySet(
    [{ chunk: { text: 'material', firstPage: 1, lastPage: 1 }, content, copied: [] }],
    [],
  );

describe('the map of a topic from a model', () => {
  it('has the id and the name of the topic, and everything else from the model', () => {
    const content = build(elasticityReply);
    const map = toModelMap(topic, content, NOW);
    const name = 'Wykład 3 · Elastyczność, dr Anna Nowak';
    const [, ...branches] = content.subject.mindMap.nodes;
    expect(map).toEqual({
      subject: {
        ...content.subject,
        id: `topic-${topic.id}`,
        title: { pl: name, en: name },
        mindMap: {
          nodes: [{ id: 'root', label: { pl: name, en: name }, parentId: null }, ...branches],
        },
      },
      flashcards: content.flashcards,
      appliedAt: NOW,
    });
    expect(map?.subject.exercises).toHaveLength(1);
    expect(decode(studySet, map)).toEqual({ ok: true, value: map });
  });

  it('loses the exercises when one of them breaks a rule', () => {
    const answer = { ...elasticityExercise.answer, formula: 'dq / (dp - 5)' };
    const content = build({ ...elasticityReply, exercises: [{ ...elasticityExercise, answer }] });
    expect(checkStudySet(content).findings).not.toEqual([]);
    const map = toModelMap(topic, content, NOW);
    expect(map?.subject.exercises).toEqual([]);
    expect(map?.subject.topics).toEqual(content.subject.topics);
    expect(map?.flashcards).toEqual(content.flashcards);
  });

  it('is null when a text breaks a rule', () => {
    const { subject } = appealReply;
    const description = { pl: 'Pytania: jan.kowalski@example.edu', en: 'Questions by e-mail.' };
    const content = build({ ...appealReply, subject: { ...subject, description } });
    expect(toModelMap(topic, content, NOW)).toBeNull();
  });
});
