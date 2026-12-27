import { getErrorCode } from '@/lib/error-utils'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Refusals that are fixed on the customer's record. */
const CUSTOMER_FIX_CODES = new Set(['AT_RECIPIENT_UID_REQUIRED', 'CUSTOMER_IDENTITY_INCOMPLETE'])

export function isCustomerFixError(error: unknown): boolean {
  return CUSTOMER_FIX_CODES.has(getErrorCode(error) ?? '')
}

/** The customer page, which then offers the way back to the draft. */
export function customerFixPath(customerId: string | undefined, invoiceId: string | undefined): string | undefined {
  if (!customerId || !invoiceId) return undefined
  const draftPath = APP_ROUTE_PATHS.salesInvoiceEdit.replace(':id', invoiceId)
  const customerPath = APP_ROUTE_PATHS.customerDetail.replace(':id', encodeURIComponent(customerId))
  return `${customerPath}?returnTo=${encodeURIComponent(draftPath)}`
}
