import { normalizeApiError } from '@/api/api-error'

export const ESTIMATE_NOT_APPROVED_CODE = 'WORKSHOP_ESTIMATE_NOT_APPROVED'

/** AUT-2023: the number of the estimate that blocks completing or invoicing, or null for any other error. */
export function estimateNotApprovedNumber(error: unknown): string | null {
  const normalized = normalizeApiError(error)
  if (normalized?.code !== ESTIMATE_NOT_APPROVED_CODE) return null
  return normalized.params.estimateNumber ?? ''
}
