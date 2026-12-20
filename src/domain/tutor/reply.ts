export interface TutorReply {
  /** As the model wrote it, so it may name no topic of the subject. */
  readonly claimedTopicId: string | null;
  readonly text: string;
}

/** The whole line, with any Markdown around it. Local models also translate the word or add the title. */
const TOPIC_LINE =
  /^[\s>#*_`-]*(?:topic|temat)[\s*_`]*:[\s*_`"'<[(]*(?:(?<id>[a-z0-9]+(?:[-_][a-z0-9]+)*)[\s*_`"'>\]).]*(?<remark>(?:[:,;(|]|\s[–—-]).*)?)?$/i;

/**
 * Reads what `buildPrompt` asks the model for: a line `topic: <id>`, then the answer. Some local
 * servers send what the model thought before them.
 */
export function parseReply(reply: string): TutorReply {
  const [answer = ''] = reply.split('</think>').slice(-1);
  const text = answer.replace(/\r\n?/g, '\n').trim();
  const [firstLine = '', ...rest] = text.split('\n');
  const topicLine = TOPIC_LINE.exec(firstLine);
  const { id, remark } = topicLine?.groups ?? {};
  const below = rest.join('\n').trim();
  if (topicLine === null || (remark !== undefined && below === '')) {
    return { claimedTopicId: null, text };
  }
  return { claimedTopicId: id?.toLowerCase() === 'none' ? null : (id ?? null), text: below };
}
