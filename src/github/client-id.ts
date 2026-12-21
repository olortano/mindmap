declare const CHECKED: unique symbol;

/** The public ID of an OAuth app. It is not a secret. */
export type ClientId = string & { readonly [CHECKED]: true };

/** Null when the app was built without a usable ID. Everything but sending to GitHub still works. */
export function githubClientId(
  value: unknown = import.meta.env.VITE_GITHUB_OAUTH_CLIENT_ID,
): ClientId | null {
  return isClientId(value) ? value : null;
}

function isClientId(value: unknown): value is ClientId {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{10,64}$/.test(value);
}
