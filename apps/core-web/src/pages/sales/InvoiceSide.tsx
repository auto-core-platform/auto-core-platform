import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { EInvoiceDocumentCard } from '@/components/e-invoice/EInvoiceDocumentCard'
import { InvoiceDunningSection } from '@/components/finance/dunning/record-section'
import { InvoicePaymentCard } from '@/components/finance/InvoicePaymentCard'
import type { InvoicePayments } from '@/components/finance/use-invoice-payments'
import { FactList } from '@/components/page/FactList'
import { PageCard } from '@/components/page/PageCard'
import { RecordTasksCard } from '@/components/tasks/RecordTasksCard'
import { formatCurrency, formatDate } from '@/lib/format'
import { CreditNoteRequestsCard } from './CreditNoteRequestsCard'
import { InvoiceDeliveryCard } from './InvoiceDeliveryCard'
import { RelatedCreditNotesCard } from './RelatedCreditNotesCard'
import { InvoiceWarrantyClaimsCard } from './InvoiceWarrantyClaimsCard'
import { invoiceCustomerName } from './use-invoice-facts'

/** "24.12. – 26.12.2026", or one day; falls back to the invoice date like the PDF does. */
function formatSupplyPeriod({ supply_date_from: from, supply_date_to: to, date }: Invoice) {
  const first = formatDate(from ?? date)
  const last = to ? formatDate(to) : first
  if (last === first) return first
  const isSameYear = first.slice(-4) === last.slice(-4)
  return `${isSameYear ? first.slice(0, -4) : first} – ${last}`
}

function InvoiceDataCard({ invoice, savings }: Pick<Props, 'invoice' | 'savings'>) {
  const { t } = useTranslation('sales')
  const terms = invoice.payment_terms?.text
  return (
    <PageCard title={t('invoices.detail.invoiceInfo')} testId="invoice-data">
      <FactList
        items={[
          { id: 'date', label: t('invoices.detail.date'), value: invoice.status === 'DRAFT' ? t('invoices.draft.setOnIssue') : formatDate(invoice.date) },
          { id: 'supply', label: t('invoices.detail.supplyDate'), value: formatSupplyPeriod(invoice) },
          terms ? { id: 'terms', label: t('invoices.detail.paymentTerms'), value: terms } : null,
          savings > 0 ? { id: 'savings', label: t('invoices.detail.totals.totalSavings'), value: formatCurrency(-savings), testId: 'invoice-total-savings' } : null,
        ]}
      />
    </PageCard>
  )
}

interface Props {
  invoice: Invoice
  /** All discounts of the lines together. */
  savings: number
  payments: InvoicePayments
  /** The step of the main button; the payment card does not repeat it. */
  mainId: string | undefined
  creditContext: InvoiceCreditContextResponseDto | undefined
  /** For a member who sees credit notes but may not issue one. */
  showCreditNoteGuidance: boolean
}

/** Everything beside the lines, the money first. */
export function InvoiceSide({ invoice, savings, payments, mainId, creditContext, showCreditNoteGuidance }: Props) {
  const { t } = useTranslation('sales')
  return (
    <>
      <InvoicePaymentCard
        payments={payments}
        customerName={invoiceCustomerName(invoice)}
        mainId={mainId}
      />
      <CreditNoteRequestsCard requests={creditContext?.requests} />
      <RelatedCreditNotesCard creditContext={creditContext} />
      <InvoiceWarrantyClaimsCard invoice={invoice} />
      {showCreditNoteGuidance ? <p className="text-xs text-muted-foreground">{t('invoices.detail.creditNoteGuidance')}</p> : null}
      <InvoiceDeliveryCard invoice={invoice} />
      <InvoiceDunningSection invoice={invoice} />
      {invoice.has_e_invoice ? <EInvoiceDocumentCard parent="invoices" id={invoice.id} number={invoice.invoice_number ?? invoice.id} /> : null}
      <RecordTasksCard type="invoice" id={invoice.id} compact />
      <InvoiceDataCard invoice={invoice} savings={savings} />
    </>
  )
}
