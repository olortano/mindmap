/** Keys of the supported providers by their public prefixes: OpenAI, Anthropic, OpenRouter, xAI, Google. */
const API_KEY = /\b(?:sk-[\w-]{16,}|xai-[\w-]{16,}|AIza[\w-]{30,})/g;

/** A student may paste a key into a question. It must not reach SQLite, an export or a provider. */
export function redactApiKeys(text: string): string {
  return text.replace(API_KEY, '[REDACTED]');
}
