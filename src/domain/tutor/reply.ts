export interface TutorReply {
  /** As the model wrote it, so it may name no topic of the subject. */
  readonly claimedTopicId: string | null;
  /** Without the topic line and without blank lines around it. */
  readonly text: string;
}

/** The whole line, with any Markdown around it. Local models also translate the word. */
const TOPIC_LINE =
  /^[\s>#*_`-]*(?:topic|temat)[\s*_`]*:[\s*_`"'<[(]*(?<id>[a-z0-9]+(?:[-_][a-z0-9]+)*)?[\s*_`"'>\]).]*$/i;

/** Keeps a hostile server from freezing the app, because TOPIC_LINE is slow on a long line. */
const MAX_TOPIC_LINE = 200;

/** Reads what `buildPrompt` asks the model for: a line `topic: <id>`, then the answer. */
export function parseReply(reply: string): TutorReply {
  const text = reply.replace(/\r\n?/g, '\n').trim();
  const [firstLine = '', ...rest] = text.split('\n');
  const topicLine = firstLine.length > MAX_TOPIC_LINE ? null : TOPIC_LINE.exec(firstLine);
  if (topicLine === null) return { claimedTopicId: null, text };
  const id = topicLine.groups?.id;
  return {
    claimedTopicId: id === undefined || id.toLowerCase() === 'none' ? null : id,
    text: rest.join('\n').trim(),
  };
}
