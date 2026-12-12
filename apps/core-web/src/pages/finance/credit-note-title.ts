import type { TFunction } from 'i18next'

type CreditNoteTitleParts = {
  creditNumber: string | null | undefined
  invoiceNumber: string | null | undefined
  customerName: string | null | undefined
}

/** Credit number, or for a draft a name from the origin invoice and customer (never an id fragment). */
export function creditNoteDisplayTitle(t: TFunction<'finance'>, parts: CreditNoteTitleParts): string {
  if (parts.creditNumber) return parts.creditNumber
  if (parts.invoiceNumber && parts.customerName) {
    return t('shared.draftForInvoiceCustomer', { invoice: parts.invoiceNumber, customer: parts.customerName })
  }
  if (parts.invoiceNumber) return t('shared.draftForInvoice', { invoice: parts.invoiceNumber })
  return t('shared.draftPlain')
}
