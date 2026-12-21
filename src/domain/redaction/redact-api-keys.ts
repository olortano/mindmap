/**
 * Keys by their public prefixes: OpenAI, Anthropic, OpenRouter, xAI, Google, Perplexity, Groq,
 * Hugging Face and GitHub tokens. The digit tells a key from words such as `sk-learn-linear-regression`.
 */
const API_KEY =
  /(?<![\p{L}\p{N}])(?:(?:(?:sk|xai|pplx)-|gsk_|hf_|gh[opusr]_|github_pat_)[\w-]{16,}|AIza[\w-]{30,})/gu;

/** A student may paste a key anywhere. It must not reach SQLite, an export or a provider. */
export function redactApiKeys(text: string): string {
  return text.replace(API_KEY, (found) => (/\d/.test(found) ? '[REDACTED]' : found));
}
