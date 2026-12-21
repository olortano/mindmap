const REDACTED = '[REDACTED]';

/** Shorter keys are dummies such as `none`, which local servers ask for. They are ordinary words. */
export const MIN_SECRET_LENGTH = 12;

/** No ordinary text holds this many characters of a key in a row. */
const PIECE_LENGTH = 8;

const WHITESPACE = /\s+/g;

/** Wraps an API key or a GitHub token so that logging, interpolating or serializing it never prints the key. */
export class ApiKeySecret {
  readonly #apiKey: string;

  constructor(apiKey: string) {
    this.#apiKey = apiKey;
  }

  /** The raw key. Biome rejects calls outside `src/ai/`, `src/github/` and `src/secrets/`. */
  revealApiKey(): string {
    return this.#apiKey;
  }

  /**
   * Whether the text holds the key or a piece of it, also broken over lines. Catches a pasted key
   * that has no prefix `redactApiKeys` knows, before the text is stored or sent.
   */
  isIn(text: string): boolean {
    const key = this.#apiKey.replace(WHITESPACE, '');
    if (key.length < MIN_SECRET_LENGTH) return false;
    const compact = text.replace(WHITESPACE, '');
    for (let start = 0; start + PIECE_LENGTH <= key.length; start += 1) {
      if (compact.includes(key.slice(start, start + PIECE_LENGTH))) return true;
    }
    return false;
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }
}
