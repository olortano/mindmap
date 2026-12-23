import { type ListedTopic, topicName, topicStatus } from '../domain/course/topic';
import type { StudySubject } from '../domain/kb-intake/study-set';
import type { Locale } from '../i18n/translate';

export const courseScope = (topicId: string) => `course:${topicId}`;
export const kbScope = (topicId: string) => `kb:${topicId}`;

/** What a test can be about. */
export type TestScope =
  | { readonly type: 'subject' }
  | { readonly type: 'course'; readonly topic: ListedTopic }
  | { readonly type: 'kb'; readonly topicId: string };

/** The course topics that have something to ask about. A map without its files is out of date. */
export function topicsWithFiles(topics: readonly ListedTopic[]): readonly ListedTopic[] {
  return topics.filter((topic) => topicStatus(topic) !== 'no-files');
}

/** A topic that is gone, or has lost its files, leaves the whole subject. */
export function scopeOf(
  scopeId: string | null,
  subject: StudySubject,
  topics: readonly ListedTopic[],
): TestScope {
  const topic = topicsWithFiles(topics).find(({ id }) => courseScope(id) === scopeId);
  if (topic !== undefined) return { type: 'course', topic };
  const inBase = subject.topics.find(({ id }) => kbScope(id) === scopeId);
  return inBase === undefined ? { type: 'subject' } : { type: 'kb', topicId: inBase.id };
}

export function scopeTitle(scope: TestScope, subject: StudySubject, locale: Locale): string {
  const title = subject.title[locale];
  switch (scope.type) {
    case 'subject':
      return title;
    case 'course':
      return `${title}: ${topicName(scope.topic)}`;
    case 'kb': {
      const topic = subject.topics.find(({ id }) => id === scope.topicId);
      return topic === undefined ? title : `${title}: ${topic.title[locale]}`;
    }
  }
}

/** Files can still turn out to hold no text. */
export function hasMaterial(subject: StudySubject, topics: readonly ListedTopic[]): boolean {
  const { topics: inBase, glossary, flashcards } = subject;
  return [inBase, glossary, flashcards, topicsWithFiles(topics)].some(({ length }) => length > 0);
}
