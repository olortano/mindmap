import { type MultipleChoiceExercise, shuffleOptions } from '../exercises/multiple-choice';
import { fold } from '../knowledge/fold';
import type { GlossaryTerm, Subject, Topic } from '../knowledge/subject';
import { findTerms } from './glossary-terms';
import type { QuizQuestion } from './thread';
import type { Locale } from './words';

const MAX_QUESTIONS = 3;
const MAX_OPTIONS = 4;

/**
 * Asks about the terms that the student's question names, then about those of the topic. Empty when
 * no term fits or the glossary has nothing to choose between.
 */
export function quizQuestions(
  subject: Subject,
  question: string,
  topic: Topic | null,
  locale: Locale,
  random: () => number,
): readonly QuizQuestion[] {
  const { glossary } = subject;
  const named = findTerms(question, glossary, locale).map(({ termId }) => termId);
  return [...new Set([...named, ...(topic?.glossaryIds ?? [])])]
    .flatMap((id) => glossary.find((term) => term.id === id) ?? [])
    .flatMap((term) => {
      const others = distractorsOf(term, subject, locale).slice(0, MAX_OPTIONS - 1);
      if (others.length === 0) return [];
      const options = [term, ...others].map(({ id }) => id);
      const shuffled = shuffleOptions({ prompt: '', options, correctIndex: 0 }, random);
      return [{ termId: term.id, optionIds: shuffled.options, chosenId: null }];
    })
    .slice(0, MAX_QUESTIONS);
}

/** Null when the knowledge base no longer has one of the terms. */
export function quizExercise(
  question: QuizQuestion,
  glossary: readonly GlossaryTerm[],
  locale: Locale,
): MultipleChoiceExercise | null {
  const options = question.optionIds.flatMap((id) => glossary.find((term) => term.id === id) ?? []);
  const correctIndex = options.findIndex(({ id }) => id === question.termId);
  const correct = options[correctIndex];
  if (correct === undefined || options.length < question.optionIds.length) return null;
  return {
    prompt: correct.definition[locale],
    options: options.map(({ term }) => term[locale]),
    correctIndex,
  };
}

/** Terms with different names, those that share a topic with the right one first. */
function distractorsOf(
  right: GlossaryTerm,
  { glossary, topics }: Subject,
  locale: Locale,
): readonly GlossaryTerm[] {
  const related = new Set(
    topics.flatMap(({ glossaryIds }) => (glossaryIds.includes(right.id) ? glossaryIds : [])),
  );
  const names = new Set([fold(right.term[locale])]);
  return [...glossary]
    .sort((a, b) => Number(related.has(b.id)) - Number(related.has(a.id)))
    .filter(({ term }) => {
      const name = fold(term[locale]);
      return !names.has(name) && names.add(name);
    });
}
