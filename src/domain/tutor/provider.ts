import { type Decoder, nullable, object, oneOf, refine, string } from '../decoding/decoder';
import { redactApiKeys } from '../redaction/redact-api-keys';

export const CLOUD_PROVIDERS = ['openai', 'xai', 'anthropic', 'gemini', 'openrouter'] as const;
export const LOCAL_PROVIDERS = ['ollama', 'lm-studio'] as const;

export type CloudProvider = (typeof CLOUD_PROVIDERS)[number];
export type LocalProvider = (typeof LOCAL_PROVIDERS)[number];

/** Where the Tutor sends questions. API keys are not part of it: they live in the OS keychain. */
export type ProviderSettings =
  | { readonly provider: CloudProvider; readonly model: string; readonly baseUrl: null }
  | {
      readonly provider: LocalProvider | 'custom';
      readonly model: string;
      /** Without a slash at the end. Requests go to `${baseUrl}/chat/completions`. */
      readonly baseUrl: string;
    };

/** Where these apps listen unless the user changed the port. */
export const LOCAL_BASE_URLS: Readonly<Record<LocalProvider, string>> = {
  ollama: 'http://localhost:11434/v1',
  'lm-studio': 'http://localhost:1234/v1',
};

const LOOPBACK_URL =
  /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5}(?:\/[\w.~-]+)*|(?:\/[\w.~-]+)+)$/;
const HTTPS_URL = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*(?::\d{1,5})?(?:\/[\w.~-]+)*$/;

const withoutApiKey = (format: RegExp) => ({
  test: (text: string) => format.test(text) && redactApiKeys(text) === text,
});

interface ProviderFields {
  readonly provider: ProviderSettings['provider'];
  readonly model: string;
  readonly baseUrl: string | null;
}

const providerFields = refine(
  object<ProviderFields>({
    provider: oneOf([...CLOUD_PROVIDERS, ...LOCAL_PROVIDERS, 'custom']),
    model: string(withoutApiKey(/^[A-Za-z0-9][\w.:/@+-]{0,199}$/)),
    baseUrl: nullable(string()),
  }),
  ({ provider, baseUrl }) =>
    acceptsBaseUrl(provider, baseUrl) ? [] : [{ path: 'baseUrl', code: 'bad-format' }],
);

/** `providerFields` has already checked that the base URL belongs to the provider. */
export const providerSettings = providerFields as Decoder<ProviderSettings>;

/**
 * Plain HTTP stays on this computer. No address can carry a password, a query or a key that
 * `redactApiKeys` recognizes.
 */
function acceptsBaseUrl(provider: ProviderSettings['provider'], baseUrl: string | null): boolean {
  if (isCloud(provider)) return baseUrl === null;
  if (baseUrl === null) return false;
  if (withoutApiKey(LOOPBACK_URL).test(baseUrl)) return true;
  return provider === 'custom' && withoutApiKey(HTTPS_URL).test(baseUrl);
}

/**
 * The keychain entry with the API key for these settings, or null when none is needed. The key of a
 * custom provider belongs to one origin, so an imported base URL never receives the key of another.
 */
export function keyAccountOf(settings: ProviderSettings): string | null {
  if (settings.baseUrl === null) return settings.provider;
  if (settings.provider !== 'custom') return null;
  return `custom:${settings.baseUrl.split('/').slice(0, 3).join('/')}`;
}

/**
 * False for an address on the internet. A backup from somebody else could send every question there,
 * and the student has to enter the key for it again anyway.
 */
export function isImportable({ provider, baseUrl }: ProviderSettings): boolean {
  return provider !== 'custom' || LOOPBACK_URL.test(baseUrl);
}

/** True only when nothing leaves this computer. */
export function isOnDevice({ baseUrl }: ProviderSettings): boolean {
  return baseUrl !== null && LOOPBACK_URL.test(baseUrl);
}

function isCloud(provider: string): provider is CloudProvider {
  return CLOUD_PROVIDERS.some((cloud) => cloud === provider);
}
