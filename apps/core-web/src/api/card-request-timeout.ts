import type { FetchWithAuthInit } from './client'

/** Opt-in for the dashboard cards: report and list pages sharing the same hooks keep the default read timeout. */
export type CardRequestOptions = { cardTimeout?: boolean }

const DASHBOARD_CARD_REQUEST_TIMEOUT_MS = 10_000

/**
 * Dashboard cards must end in an error state with retry sooner than other reads when the server never answers.
 * The shorter limit goes through fetchWithAuth, so it throws REQUEST_TIMEOUT like every other read timeout.
 * React Query's signal stays, so an unmounted card also cancels its request.
 */
export function cardRequestInit(querySignal: AbortSignal, { cardTimeout }: CardRequestOptions = {}): FetchWithAuthInit {
  return { signal: querySignal, timeoutMs: cardTimeout ? DASHBOARD_CARD_REQUEST_TIMEOUT_MS : undefined }
}
