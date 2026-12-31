import { getErrorMessage } from '@/lib/error-utils'
import { invoiceNumberTakenNotice } from '@/lib/invoice-number-taken'
import { taxCaseAccountPath } from '@/lib/tax-case-account'

/** A refused issuance that is fixed in the settings, with the way there. */
export type InvoiceSettingsNotice = {
  reason: 'numberTaken' | 'taxCaseAccount'
  message: string
  settingsPath: string
}

/** Notice for a taken invoice number (AUT-3468) or a tax case without account (AUT-4866); null for other errors. */
export function invoiceSettingsNotice(error: unknown): InvoiceSettingsNotice | null {
  const numberTaken = invoiceNumberTakenNotice(error)
  if (numberTaken) return { reason: 'numberTaken', ...numberTaken }
  const settingsPath = taxCaseAccountPath(error)
  return settingsPath ? { reason: 'taxCaseAccount', message: getErrorMessage(error), settingsPath } : null
}
