import { normalizeApiError } from '@/api/api-error'
import { getErrorMessage } from '@/lib/error-utils'

export const INVOICE_NUMBER_ALREADY_USED_CODE = 'INVOICE_NUMBER_ALREADY_USED'

export type InvoiceNumberTakenNotice = {
  message: string
  /** Number series settings of the legal entity whose series ran into the taken number. */
  settingsPath: string
}

/** Notice for an issuance refused because its number is taken (AUT-3468); null for other errors. */
export function invoiceNumberTakenNotice(error: unknown): InvoiceNumberTakenNotice | null {
  const apiError = normalizeApiError(error)
  if (apiError?.code !== INVOICE_NUMBER_ALREADY_USED_CODE) return null
  const { legalEntityId } = apiError.params
  const query = legalEntityId ? `?legalEntityId=${encodeURIComponent(legalEntityId)}` : ''
  return { message: getErrorMessage(error), settingsPath: `/settings/finance${query}` }
}
