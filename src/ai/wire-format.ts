import type { TutorPrompt } from '../domain/tutor/prompt';
import { at } from './json';

export interface ModelAnswer {
  /** Empty when the reply has no answer in the place where this format keeps it. */
  readonly text: string;
  readonly ending: 'complete' | 'truncated' | 'refused';
}

export interface WireFormat {
  readonly url: (baseUrl: string, model: string) => string;
  /** The only place where a key enters a request. URLs and bodies end up in logs. */
  readonly keyHeaders: (apiKey: string) => Readonly<Record<string, string>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: (model: string, prompt: TutorPrompt) => unknown;
  readonly read: (reply: unknown) => ModelAnswer;
}

/** Why a model stopped, in the words of all three formats. Any other reason is a complete answer. */
const ENDINGS: ReadonlyMap<unknown, ModelAnswer['ending']> = new Map([
  ['length', 'truncated'],
  ['content_filter', 'refused'],
  ['max_tokens', 'truncated'],
  ['model_context_window_exceeded', 'truncated'],
  ['refusal', 'refused'],
  ['MAX_TOKENS', 'truncated'],
  ['SAFETY', 'refused'],
  ['RECITATION', 'refused'],
  ['BLOCKLIST', 'refused'],
  ['PROHIBITED_CONTENT', 'refused'],
  ['SPII', 'refused'],
  ['ESCALATION', 'refused'],
]);

const endingOf = (reason: unknown) => ENDINGS.get(reason) ?? 'complete';

function joinText(parts: unknown, isAnswer: (part: unknown) => boolean): string {
  if (!Array.isArray(parts)) return '';
  return parts
    .filter(isAnswer)
    .map((part) => at(part, 'text'))
    .filter((text) => typeof text === 'string')
    .join('');
}

const isTextBlock = (part: unknown) => at(part, 'type') === 'text';

export const openAiFormat: WireFormat = {
  url: (baseUrl) => `${baseUrl}/chat/completions`,
  keyHeaders: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
  body: (model, { system, messages }) => ({
    model,
    messages: [
      { role: 'system', content: system },
      ...messages.map(({ role, text }) => ({ role, content: text })),
    ],
    stream: false,
  }),
  read: (reply) => {
    const choice = at(reply, 'choices', 0);
    const content = at(choice, 'message', 'content');
    return {
      // Some compatible servers send a list of blocks, with the model's reasoning among them.
      text: typeof content === 'string' ? content : joinText(content, isTextBlock),
      ending: at(choice, 'message', 'refusal') ? 'refused' : endingOf(at(choice, 'finish_reason')),
    };
  },
};

export const anthropicFormat: WireFormat = {
  url: (baseUrl) => `${baseUrl}/messages`,
  keyHeaders: (apiKey) => ({ 'x-api-key': apiKey }),
  headers: {
    'anthropic-version': '2023-06-01',
    // Without it the API turns down every request that comes from a webview.
    'anthropic-dangerous-direct-browser-access': 'true',
  },
  body: (model, { system, messages }) => ({
    model,
    max_tokens: 16_000,
    system,
    messages: messages.map(({ role, text }) => ({ role, content: text })),
  }),
  read: (reply) => ({
    text: joinText(at(reply, 'content'), isTextBlock),
    ending: endingOf(at(reply, 'stop_reason')),
  }),
};

export const geminiFormat: WireFormat = {
  // Google lists its models as `models/<name>`. Any other slash is part of the name.
  url: (baseUrl, model) =>
    `${baseUrl}/models/${encodeURIComponent(model.replace(/^models\//, ''))}:generateContent`,
  keyHeaders: (apiKey) => ({ 'x-goog-api-key': apiKey }),
  body: (_model, { system, messages }) => ({
    systemInstruction: { parts: [{ text: system }] },
    contents: messages.map(({ role, text }) => ({
      role: role === 'assistant' ? 'model' : 'user',
      parts: [{ text }],
    })),
  }),
  read: (reply) => {
    const candidate = at(reply, 'candidates', 0);
    return {
      text: joinText(at(candidate, 'content', 'parts'), (part) => at(part, 'thought') !== true),
      ending: at(reply, 'promptFeedback', 'blockReason')
        ? 'refused'
        : endingOf(at(candidate, 'finishReason')),
    };
  },
};
