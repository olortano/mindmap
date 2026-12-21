import { at } from '../domain/decoding/json';

export type AiFailureCode =
  | 'offline'
  | 'unreachable'
  | 'timeout'
  | 'cancelled'
  | 'missing-key'
  | 'keychain'
  | 'rejected-key'
  | 'unknown-model'
  | 'rate-limited'
  | 'no-credit'
  | 'rejected-request'
  | 'provider-error'
  | 'refused'
  | 'bad-response';

interface FailureRule {
  readonly statuses: readonly number[];
  /** Repetitions need a limit: a hostile server could freeze the app with a long text. */
  readonly says?: RegExp;
  readonly code: AiFailureCode;
}

const WRONG_KEY = /"API_KEY_INVALID"|incorrect api key/i;
const FLAGGED =
  /"flagged_input"|"content_filter"|"content_policy_violation"|"invalid_prompt"|usage guidelines/i;
// Gemini mentions "billing details" in its ordinary rate limit, so that phrase does not count.
const OUT_OF_CREDIT =
  /"insufficient_quota"|"credit_balance_exhausted"|_(?:spend|usage)_limit_(?:exceeded|reached)"|"limit_source"|credit balance is too low|prepay\w{0,12} credits|all available credits|have any credits|reached your [\w ]{0,40}usage limits/i;
const NO_SUCH_MODEL =
  /model_not_found|model not found|invalid model|not a valid model|no models loaded/i;
const BLOCKED_PLACE = /unsupported_country|country, region/i;
const BROWSER_BLOCKED = /CORS requests are not allowed/;

/** The first rule that fits wins. */
const FAILURE_RULES: readonly FailureRule[] = [
  { statuses: [400], says: WRONG_KEY, code: 'rejected-key' },
  { statuses: [400, 403], says: FLAGGED, code: 'refused' },
  { statuses: [400, 403, 429], says: OUT_OF_CREDIT, code: 'no-credit' },
  { statuses: [400], says: NO_SUCH_MODEL, code: 'unknown-model' },
  { statuses: [401], says: BROWSER_BLOCKED, code: 'rejected-request' },
  { statuses: [401], code: 'rejected-key' },
  { statuses: [402], code: 'no-credit' },
  { statuses: [403], says: BLOCKED_PLACE, code: 'rejected-request' },
  // A 403 without JSON comes from a proxy, or from Ollama when it does not allow the app's origin.
  { statuses: [403], says: /./, code: 'rejected-key' },
  // A wrong path in a custom base URL is a 404 too, but that reply does not mention a model.
  { statuses: [404], says: /model|no endpoints found/i, code: 'unknown-model' },
  { statuses: [408, 504], code: 'timeout' },
  { statuses: [500], says: /"timeout_error"/, code: 'timeout' },
  { statuses: [429], code: 'rate-limited' },
];

/** `details` is the JSON of the reply, or empty when the reply is something else. */
export function failureOf(status: number, details: string): AiFailureCode {
  const rule = FAILURE_RULES.find(
    ({ statuses, says }) => statuses.includes(status) && (says?.test(details) ?? true),
  );
  if (rule) return rule.code;
  if (status >= 500) return 'provider-error';
  return status >= 400 ? 'rejected-request' : 'bad-response';
}

/** OpenRouter and some local servers report a failure inside a reply with status 200. */
export function failureInside(reply: unknown, details: string): AiFailureCode | null {
  const error = at(reply, 'error') ?? at(reply, 'choices', 0, 'error') ?? null;
  if (error === null) return null;
  const status = at(error, 'code');
  return typeof status === 'number' && status >= 400
    ? failureOf(status, details)
    : 'provider-error';
}
