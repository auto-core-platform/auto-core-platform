import type { TFunction } from 'i18next'
import type { Invoice } from '@/api/types'

/** Invoice number, else "Draft <draft number>", else null (never an ID fragment). */
export function invoiceDisplayTitle(
  t: TFunction<'sales'>,
  invoice: Pick<Invoice, 'invoice_number' | 'draft_number'> | null | undefined,
): string | null {
  if (invoice?.invoice_number) return invoice.invoice_number
  if (invoice?.draft_number) return t('shared.invoiceDraftTitle', { number: invoice.draft_number })
  return null
}
