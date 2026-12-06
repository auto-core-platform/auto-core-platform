/** Dashboard cards must end in an error state with retry when the server never answers, not stay a skeleton forever. */
const DASHBOARD_CARD_REQUEST_TIMEOUT_MS = 10_000

export function dashboardCardRequestSignal(): AbortSignal {
  return AbortSignal.timeout(DASHBOARD_CARD_REQUEST_TIMEOUT_MS)
}
