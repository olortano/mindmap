import { checkStudySet } from '../kb-intake/check-study-set';
import type { StudySet, StudySetContent } from '../kb-intake/study-set';
import type { LocalizedText } from '../knowledge/subject';
import { type CourseTopic, mapSubjectId, topicName } from './topic';

/**
 * The study set that `distill` made, as the map of a topic. Null when it breaks a rule even without
 * its exercises. Text copied from the material is fine: the map stays on this device.
 */
export function toModelMap(
  topic: CourseTopic,
  content: StudySetContent,
  now: number,
): StudySet | null {
  const withoutExercises = { ...content, subject: { ...content.subject, exercises: [] } };
  // Before the names change: what the student called the topic is no mistake of the model.
  const sound = [content, withoutExercises].find((set) => checkStudySet(set).findings.length === 0);
  if (sound === undefined) return null;
  const { subject, flashcards } = sound;
  const name = topicName(topic);
  const title: LocalizedText = { pl: name, en: name };
  const nodes = subject.mindMap.nodes.map((node) =>
    node.parentId === null ? { ...node, label: title } : node,
  );
  return {
    subject: { ...subject, id: mapSubjectId(topic.id), title, mindMap: { nodes } },
    flashcards,
    appliedAt: now,
  };
}
