/**
 * Keys of the supported providers by their public prefixes: OpenAI, Anthropic, OpenRouter, xAI and
 * Google. The digit tells a key from words such as `sk-learn-linear-regression`.
 */
const API_KEY = /\b(?:(?:sk|xai)-[\w-]{16,}|AIza[\w-]{30,})/g;

/** A student may paste a key anywhere. It must not reach SQLite, an export or a provider. */
export function redactApiKeys(text: string): string {
  return text.replace(API_KEY, (found) => (/\d/.test(found) ? '[REDACTED]' : found));
}
