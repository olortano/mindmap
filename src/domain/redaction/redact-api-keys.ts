/**
 * Keys by their public prefixes: OpenAI, Anthropic, OpenRouter, xAI, Google, Perplexity, Groq,
 * Hugging Face and GitHub tokens. The digit tells a key from words such as `sk-learn-linear-regression`.
 */
const API_KEY =
  /(?<![\p{L}\p{N}])(?:(?:(?:sk|xai|pplx)-|gsk_|hf_|gh[opusr]_|github_pat_)[\w-]{16,}|AIza[\w-]{30,})/gu;
/** Every key has one of these. The full search is slow in WebKit, and most texts have no key. */
const KEY_PREFIX = /(?:sk|xai|pplx)-|(?:gsk|hf|gh[opusr]|github_pat)_|AIza/;

/** A student may paste a key anywhere. It must not reach SQLite, an export or a provider. */
export function redactApiKeys(text: string): string {
  if (!KEY_PREFIX.test(text)) return text;
  return text.replace(API_KEY, (found) => (hasDigit(found) ? '[REDACTED]' : found));
}

export function findApiKeys(text: string): readonly string[] {
  return [...text.matchAll(API_KEY)].map(([found]) => found).filter(hasDigit);
}

/**
 * Redacts each text on its own. In JSON a line break is written as `\n`, and its letter right before
 * a key would hide the key.
 */
export function withoutApiKeys<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), (_key, item: unknown) =>
    typeof item === 'string' ? redactApiKeys(item) : item,
  );
}

function hasDigit(text: string): boolean {
  return /\d/.test(text);
}
