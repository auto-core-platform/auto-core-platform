import { normalizeApiError } from '@/api/api-error'

const CUSTOMER_EMAIL_TAKEN_CODE = 'CUSTOMER_EMAIL_TAKEN'

export type ExistingCustomerRef = { id: string; name: string }

/** The same-tenant customer a refused create names (409 CUSTOMER_EMAIL_TAKEN), or null for any other error. */
export function parseEmailTakenCustomer(error: unknown): ExistingCustomerRef | null {
  const normalized = normalizeApiError(error)
  if (normalized?.code !== CUSTOMER_EMAIL_TAKEN_CODE) return null
  const id = normalized.params.existingCustomerId
  if (!id) return null
  return { id, name: normalized.params.existingCustomerName ?? '' }
}
