/**
 * A request that never reached the server (offline, dropped Wi-Fi). Browsers reject `fetch` with a TypeError;
 * Firebase reports a failed token refresh with `auth/network-request-failed`. Not a 4xx/5xx answer.
 */
export function isNetworkError(error: unknown): boolean {
  if (error instanceof TypeError) return true
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'auth/network-request-failed'
}
