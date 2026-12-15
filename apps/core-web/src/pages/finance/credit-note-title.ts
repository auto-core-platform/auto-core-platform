import type { TFunction } from 'i18next'

type CreditNoteTitleParts = {
  creditNumber: string | null | undefined
  invoiceNumber: string | null | undefined
  customerName: string | null | undefined
  status?: string | null
}

function draftTitle(t: TFunction<'finance'>, parts: CreditNoteTitleParts): string {
  if (parts.invoiceNumber && parts.customerName) {
    return t('creditNotes.title.draftForInvoiceCustomer', {
      invoice: parts.invoiceNumber,
      customer: parts.customerName,
    })
  }
  if (parts.invoiceNumber) return t('creditNotes.title.draftForInvoice', { invoice: parts.invoiceNumber })
  return t('creditNotes.title.draftPlain')
}

/** Credit number, or for a draft a "Gutschrift-Entwurf" name from the origin invoice and customer (never an id fragment). A voided draft keeps its name with a void marker. */
export function creditNoteDisplayTitle(t: TFunction<'finance'>, parts: CreditNoteTitleParts): string {
  if (parts.creditNumber) return parts.creditNumber
  const title = draftTitle(t, parts)
  return parts.status === 'VOID' ? t('creditNotes.title.voided', { title }) : title
}
