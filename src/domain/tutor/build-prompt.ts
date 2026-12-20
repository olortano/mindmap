import type { Subject, Topic } from '../knowledge/subject';
import type { PromptMessage, TutorPrompt } from './prompt';
import { questionsOf } from './questions';
import { redactApiKeys } from './redact-api-keys';
import type { TutorMessage, TutorRequest, TutorThread } from './thread';
import { pinnedTopic, rankTopics } from './topics';
import type { Locale } from './words';

interface Style {
  /** Stands before the question in the message that a button sends. */
  readonly task: string;
  readonly rules: readonly string[];
}

const QUESTION_RULES: readonly string[] = [
  'Answer the question directly in the first sentence, then explain why.',
  'Use the terms of the knowledge base and say what each one means when you first use it.',
  'Keep it to a few short paragraphs.',
];

const BUTTON_STYLES: Readonly<Record<Exclude<TutorRequest, 'question'>, Style>> = {
  simpler: {
    task: 'Explain it again in a simpler way.',
    rules: [
      'Use everyday words and short sentences.',
      'Introduce no new terms.',
      'End with exactly one short question that checks if the student understood.',
    ],
  },
  example: {
    task: 'Explain it with one worked example.',
    rules: [
      'Use one concrete example with numbers, tied to the topic.',
      'Solve it in numbered steps and show the calculation in each step.',
      'End with one sentence on what the result means.',
    ],
  },
  analogy: {
    task: 'Explain it with one analogy.',
    rules: [
      'Use one analogy from everyday life.',
      'Map it part by part: say which part of the analogy stands for which part of the topic.',
      'Say where the analogy stops being true.',
    ],
  },
};

const LANGUAGES: Readonly<Record<Locale, string>> = { pl: 'Polish', en: 'English' };

const MAX_MESSAGES = 12;
/** A model on the student's computer may read only about 4000 tokens. */
const MAX_UNPINNED_TOPICS = 2;

/** For a thread whose last message is from the student. That message decides the style. */
export function buildPrompt(subject: Subject, thread: TutorThread, locale: Locale): TutorPrompt {
  const sections: readonly (readonly [string, string])[] = [
    [
      'Role',
      `You are a patient tutor. You help a student learn the subject "${subject.title[locale]}".`,
    ],
    ['Language', `Write the whole answer in ${LANGUAGES[locale]}.`],
    ['How to explain', howToExplain(thread.messages.at(-1))],
    ['Knowledge base', knowledgeBase(subject, thread, locale)],
    [
      'When the knowledge base is not enough',
      'Base the answer on the knowledge base above. When it does not cover the question, say so ' +
        'first, and mark what you add as general knowledge. Never make up facts or sources.',
    ],
    [
      'Topic ids',
      subject.topics.map(({ id, title }) => `- ${id}: ${title[locale]}`).join('\n') || 'None.',
    ],
    [
      'Reply format',
      'Start with one line `topic: <id>`, where <id> is the one id from the list above that fits ' +
        'the question best. When none fits, write `topic: none`. Do not translate that line. ' +
        'Leave a blank line after it and then write the answer.',
    ],
  ];
  return {
    system: sections.map(([title, text]) => `## ${title}\n${text}`).join('\n\n'),
    messages: promptMessages(thread.messages, locale),
  };
}

function howToExplain(last: TutorMessage | undefined): string {
  return last?.request === 'question'
    ? listOf(QUESTION_RULES)
    : 'Follow the instructions in the last message.';
}

function knowledgeBase(subject: Subject, thread: TutorThread, locale: Locale): string {
  const pinned = pinnedTopic(subject, thread);
  const question = questionsOf(thread.messages, locale).at(-1)?.text ?? '';
  const topics = pinned
    ? [pinned]
    : rankTopics(subject, question, locale)
        .slice(0, MAX_UNPINNED_TOPICS)
        .flatMap((id) => subject.topics.find((topic) => topic.id === id) ?? []);
  return topics.map((topic) => describeTopic(topic, subject, locale)).join('\n\n') || 'Empty.';
}

function describeTopic(topic: Topic, { glossary }: Subject, locale: Locale): string {
  const terms = glossary
    .filter(({ id }) => topic.glossaryIds.includes(id))
    .map(({ term, definition }) => `${term[locale]}: ${definition[locale]}`);
  return [`### ${topic.title[locale]} (${topic.id})`, topic.body[locale], listOf(terms)]
    .filter(Boolean)
    .join('\n\n');
}

function promptMessages(
  messages: readonly TutorMessage[],
  locale: Locale,
): readonly PromptMessage[] {
  const joined: PromptMessage[] = [];
  const first = Math.max(0, messages.length - MAX_MESSAGES);
  messages.slice(first).forEach((message, index) => {
    const role = message.role === 'student' ? 'user' : 'assistant';
    const text = redactApiKeys(textFor(message, messages.slice(0, first + index), locale));
    const previous = joined.at(-1);
    if (previous?.role === role) {
      joined.splice(-1, 1, { role, text: `${previous.text}\n\n${text}` });
    } else if (previous !== undefined || role === 'user') {
      joined.push({ role, text });
    }
  });
  return joined;
}

function textFor(
  { request, text }: TutorMessage,
  earlier: readonly TutorMessage[],
  locale: Locale,
): string {
  if (request === null || request === 'question') return text;
  const { task, rules } = BUTTON_STYLES[request];
  const question = questionsOf(earlier, locale).at(-1)?.text ?? '';
  return `${task}\nThe question was: "${question}"\n${listOf(rules)}`;
}

function listOf(items: readonly string[]): string {
  return items.map((item) => `- ${item}`).join('\n');
}
