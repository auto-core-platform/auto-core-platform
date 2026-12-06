/** Opt-in for the dashboard cards: report and list pages sharing the same hooks keep their unbounded requests. */
export type CardRequestOptions = { cardTimeout?: boolean }

const DASHBOARD_CARD_REQUEST_TIMEOUT_MS = 10_000

/**
 * Dashboard cards must end in an error state with retry when the server never answers, not stay a skeleton forever.
 * Combined with React Query's signal so an unmounted card also cancels its request. Without opt-in: no extra signal.
 */
export function cardRequestSignal(querySignal: AbortSignal, { cardTimeout }: CardRequestOptions = {}): AbortSignal | undefined {
  return cardTimeout ? AbortSignal.any([querySignal, AbortSignal.timeout(DASHBOARD_CARD_REQUEST_TIMEOUT_MS)]) : undefined
}
