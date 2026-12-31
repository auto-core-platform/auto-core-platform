import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import { formatInvoiceCustomerName } from '@/api/invoice-list'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import type { DocumentTotalsBarProps } from '@/components/document/DocumentTotalsBar'
import type { PageFact } from '@/components/page/RecordPage'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { creditNoteVatPerRate } from '@/lib/credit-note-vat'
import { formatDateShort, formatPercent } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'

/** A longer reason would push the facts apart; it stands in the side panel. */
const SHORT_REASON = 60

export const isShortReason = (reason: string) => reason.length <= SHORT_REASON

/** Who and what the credit note corrects; date and reason only while they are not fields of the draft. */
export function useCreditNoteFacts(creditNote: CreditNoteResponseDto, invoice: Invoice | undefined, isEditable: boolean): (PageFact | false)[] {
  const { t } = useTranslation('finance')
  const customerName = invoice?.customer ? formatInvoiceCustomerName(invoice) : creditNote.customerName
  return [
    Boolean(customerName) && {
      id: 'customer',
      label: t('creditNotes.detail.customer'),
      value: customerName,
      important: true,
      to: invoice?.customer ? APP_ROUTE_PATHS.customerDetail.replace(':id', invoice.customer_id) : null,
    },
    {
      id: 'invoice',
      label: t('creditNotes.detail.originalInvoice'),
      value: invoice?.invoice_number ?? creditNote.originalInvoiceNumber ?? creditNote.originalInvoiceId.slice(0, 8),
      to: APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', creditNote.originalInvoiceId),
      testId: 'credit-note-back-to-invoice',
      important: true,
    },
    creditNote.billingError === true && { id: 'cause', label: t('creditNotes.detail.cause'), value: t('creditNotes.detail.causeBillingError'), important: true },
    !isEditable && { id: 'date', label: t('columns.date'), value: formatDateShort(creditNote.date) },
    !isEditable && isShortReason(creditNote.reason) && Boolean(creditNote.reason) && { id: 'reason', label: t('columns.reason'), value: creditNote.reason },
  ]
}

/** The amounts the server stored; a draft shows them as of its last save. */
export function useCreditNoteTotals(creditNote: CreditNoteResponseDto, invoice: Invoice | undefined): Omit<DocumentTotalsBarProps, 'primaryAction'> {
  const { t } = useTranslation('finance')
  const euro = (amount: string | number) => formatCurrency(Number(amount))
  // The margin scheme shows no VAT rate.
  const perRate = invoice?.tax_mode === 'MARGIN_SCHEME' ? null : creditNoteVatPerRate(creditNote)
  return {
    label: t('creditNotes.detail.totals'),
    net: { id: 'net', label: t('creditNotes.detail.net'), text: euro(creditNote.totalNet), testId: 'credit-note-total-net' },
    vat: perRate
      ? perRate.map(({ rate, tax }) => ({ id: String(rate), label: t('creditNotes.detail.taxRate', { rate: formatPercent(rate) }), text: euro(tax), testId: `document-total-tax-${rate}` }))
      : [{ id: 'tax', label: t('creditNotes.detail.tax'), text: euro(creditNote.totalTax), testId: 'credit-note-total-tax' }],
    gross: { id: 'gross', label: t('creditNotes.detail.gross'), text: euro(creditNote.totalGross), testId: 'credit-note-total-gross' },
  }
}
