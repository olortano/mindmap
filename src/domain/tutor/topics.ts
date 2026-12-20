import type { Subject, Topic } from '../knowledge/subject';
import { contentWords } from './questions';
import type { TutorThread } from './thread';
import { isSameWord, type Locale, wordsOf } from './words';

export type TopicResolution =
  | { readonly type: 'topic'; readonly topicId: string }
  /** Empty only when the subject has no topics. */
  | { readonly type: 'chips'; readonly topicIds: readonly string[] };

const MAX_CHIPS = 3;

/** Each weight is above the sum of the smaller ones, so a title beats all the rest together. */
const WEIGHTS = { title: 8, terms: 4, summary: 2, body: 1 } as const;

/** All topic ids, the best match first and ties in the order of the subject. */
export function rankTopics(subject: Subject, question: string, locale: Locale): readonly string[] {
  return scoredTopics(subject, question, locale).map(({ topic }) => topic.id);
}

/** Null when no topic has a word of the question. */
export function bestTopic(subject: Subject, question: string, locale: Locale): Topic | null {
  const [best] = scoredTopics(subject, question, locale);
  return best !== undefined && best.score > 0 ? best.topic : null;
}

/** Null also when a later knowledge base has dropped the topic. */
export function pinnedTopic(subject: Subject, thread: TutorThread): Topic | null {
  return subject.topics.find(({ id }) => id === thread.topic?.topicId) ?? null;
}

export function resolveTopic(
  subject: Subject,
  claimedId: string | null,
  question: string,
  locale: Locale,
): TopicResolution {
  const { topics } = subject;
  const id = claimedId?.trim().toLowerCase();
  const topic = topics.length === 1 ? topics[0] : topics.find((item) => item.id === id);
  if (topic !== undefined) return { type: 'topic', topicId: topic.id };
  return { type: 'chips', topicIds: rankTopics(subject, question, locale).slice(0, MAX_CHIPS) };
}

function scoredTopics(subject: Subject, question: string, locale: Locale) {
  const asked = contentWords(question, locale);
  return subject.topics
    .map((topic) => {
      const terms = subject.glossary.filter(({ id }) => topic.glossaryIds.includes(id));
      const fields = [
        { weight: WEIGHTS.title, text: topic.title[locale] },
        { weight: WEIGHTS.terms, text: terms.map(({ term }) => term[locale]).join('\n') },
        { weight: WEIGHTS.summary, text: topic.summary[locale] },
        { weight: WEIGHTS.body, text: topic.body[locale] },
      ];
      const score = fields.reduce((sum, { weight, text }) => {
        const words = wordsOf(text, locale);
        const found = asked.filter((word) => words.some((item) => isSameWord(word, item, locale)));
        return sum + weight * found.length;
      }, 0);
      return { topic, score };
    })
    .sort((a, b) => b.score - a.score);
}
