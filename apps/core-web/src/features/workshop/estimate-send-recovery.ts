import { fetchWorkshopOrderEstimate } from '@/api/workshop-estimates'
import { getErrorCode } from '@/lib/error-utils'

/** The order could not be read after a lost send; the version may be on its way. */
export class SendOutcomeUnknownError extends Error {}

/** No answer from the server, a server error, or "not a draft any more": the version may be sent already. */
function mayBeSent(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status
  return !status || status >= 500 || getErrorCode(error) === 'ESTIMATE_NOT_DRAFT'
}

/**
 * A failed send does not say whether the version went out (AUT-3899). Reads the estimate again.
 * Resolves true when the version is sent; otherwise rejects with what the dialog should show.
 */
export async function assertSentDespite(error: unknown, orderId: string, versionId: string): Promise<true> {
  if (!mayBeSent(error)) throw error
  const estimate = await fetchWorkshopOrderEstimate(orderId).catch(() => {
    throw new SendOutcomeUnknownError()
  })
  const version = estimate?.versions.find((entry) => entry.id === versionId)
  if (version?.sent_at) return true
  throw error
}
