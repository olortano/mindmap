import { type Decoder, list, object, type Problem, refine } from '../decoding/decoder';
import { localized, slug, sourceRef, subject } from '../knowledge/decode-subject';
import { withoutApiKeys } from '../redaction/redact-api-keys';
import { timestamp } from '../snapshot/fields';
import type { Flashcard, StudySet } from './study-set';

// These rules are never looser than 0008_study_sets.sql, or an import would stop halfway.

const fields = refine(
  object<StudySet>({
    subject,
    flashcards: list(
      object<Flashcard>({
        id: slug,
        topicId: slug,
        question: localized,
        answer: localized,
        sourceRef,
      }),
      { uniqueBy: ['id'] },
    ),
    appliedAt: timestamp,
  }),
  checkReferences,
);

/** Takes API keys out of the texts first. An id with a key in it is then no id any more. */
export const studySet: Decoder<StudySet> = (value, path, problems) =>
  fields(withoutApiKeys(value), path, problems);

function checkReferences({ subject, flashcards }: StudySet): Problem[] {
  const topicIds = new Set(subject.topics.map(({ id }) => id));
  const termIds = new Set(subject.glossary.map(({ id }) => id));
  const exerciseIds = new Set<string>();
  const problems: Problem[] = [];
  const unknown = (path: string) => problems.push({ path, code: 'out-of-range' });

  subject.topics.forEach(({ glossaryIds }, index) => {
    glossaryIds.forEach((id, position) => {
      if (!termIds.has(id)) unknown(`subject.topics[${index}].glossaryIds[${position}]`);
    });
  });
  subject.exercises.forEach(({ id, topicId }, index) => {
    if (!topicIds.has(topicId)) unknown(`subject.exercises[${index}].topicId`);
    if (exerciseIds.has(id)) {
      problems.push({ path: `subject.exercises[${index}].id`, code: 'duplicate' });
    }
    exerciseIds.add(id);
  });
  flashcards.forEach(({ topicId }, index) => {
    if (!topicIds.has(topicId)) unknown(`flashcards[${index}].topicId`);
  });
  return problems;
}
