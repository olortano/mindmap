const REDACTED = '[REDACTED]';

/** Wraps an API key so that logging, interpolating or serializing it never prints the key. */
export class ApiKeySecret {
  readonly #apiKey: string;

  constructor(apiKey: string) {
    this.#apiKey = apiKey;
  }

  /** The raw key. Biome rejects calls outside `src/ai/` and `src/secrets/`. */
  revealApiKey(): string {
    return this.#apiKey;
  }

  toString(): string {
    return REDACTED;
  }

  toJSON(): string {
    return REDACTED;
  }
}
