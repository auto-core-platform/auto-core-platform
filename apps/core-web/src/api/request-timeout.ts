/** Reads that get no answer end in an error state with retry instead of an endless skeleton. */
export const READ_REQUEST_TIMEOUT_MS = 20_000
/** Longer wait for downloads that the server builds on demand (CSV export, PDF). */
export const EXPORT_REQUEST_TIMEOUT_MS = 120_000

const REQUEST_TIMEOUT_CODE = 'REQUEST_TIMEOUT'

/** Thrown when the server did not answer in time: not "no data" and not a 5xx. */
export class RequestTimeoutError extends Error {
  readonly code = REQUEST_TIMEOUT_CODE

  constructor(options?: ErrorOptions) {
    super('The server did not answer in time.', options)
    this.name = 'RequestTimeoutError'
  }
}

export function isRequestTimeoutError(error: unknown): error is RequestTimeoutError {
  return typeof error === 'object' && error !== null && (error as RequestTimeoutError).code === REQUEST_TIMEOUT_CODE
}

/**
 * Reads are bounded by default. Mutations carry no timeout: aborting a save or booking silently could hide that it went through.
 * `timeoutMs` overrides the default (longer for exports); `null` waits without limit.
 */
export function requestTimeoutMs(method: string | undefined, timeoutMs: number | null | undefined): number | null {
  if (timeoutMs !== undefined) return timeoutMs
  const upper = (method ?? 'GET').toUpperCase()
  return upper === 'GET' || upper === 'HEAD' ? READ_REQUEST_TIMEOUT_MS : null
}

/**
 * A request that never reached the server (offline, dropped Wi-Fi). Browsers reject `fetch` with a TypeError;
 * Firebase reports a failed token refresh with `auth/network-request-failed`. Not a 4xx/5xx answer.
 */
export function isNetworkError(error: unknown): boolean {
  if (error instanceof TypeError) return true
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'auth/network-request-failed'
}
