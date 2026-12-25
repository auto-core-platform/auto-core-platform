import { normalizeApiError } from '@/api/api-error'
import { i18n } from '@/lib/i18n'

export const ESTIMATE_NOT_APPROVED_CODE = 'WORKSHOP_ESTIMATE_NOT_APPROVED'

/** AUT-2023: the number of the estimate that blocks completing or invoicing, or null for any other error. */
export function estimateNotApprovedNumber(error: unknown): string | null {
  const normalized = normalizeApiError(error)
  if (normalized?.code !== ESTIMATE_NOT_APPROVED_CODE) return null
  return normalized.params.estimateNumber ?? ''
}

/**
 * AUT-3894: regenerating or issuing a draft takes no reason, so the toast says where to give one.
 * Undefined for any other error.
 */
export function draftNotApprovedToast(error: unknown): { description: string } | undefined {
  if (estimateNotApprovedNumber(error) === null) return undefined
  return { description: i18n.t('checkout.toast.estimateNotApprovedRecreate', { ns: 'workshop' }) }
}
