import { useTranslation } from 'react-i18next'
import { useSupplierEInvoice } from '@/api/supplier-e-invoices'
import type { PurchaseInvoice } from '@/api/types'
import { formatCurrency } from '@/lib/format'
import { BillEInvoiceDownloads } from './EInvoiceDownloads'
import { EInvoicePaymentNotice } from './EInvoiceWarnings'

type Props = {
  invoice: Pick<
    PurchaseInvoice,
    | 'id'
    | 'vendor_invoice_number'
    | 'total_amount'
    | 'supplier_e_invoice_receipt_id'
    | 'e_invoice'
    | 'total_difference_reason'
  >
  /** Lines without an order decision; the form counts what is on screen. */
  openLines: number
  /** Total on screen; else the stored one. */
  ourTotal?: number | null
}

/** Received e-invoice of a bill: check, totals side by side, warnings and the archived files (AUT-4302). */
export function PurchaseBillEInvoiceCard({ invoice, openLines, ourTotal }: Props) {
  const { t } = useTranslation('finance')
  // The file belongs to a company; without a site in it the amounts still come with the bill.
  const { data: receipt } = useSupplierEInvoice(invoice.supplier_e_invoice_receipt_id)
  if (!invoice.supplier_e_invoice_receipt_id) return null

  const file = invoice.e_invoice
  const total = file?.file_total ?? null
  const rows = [
    receipt && {
      label: t('purchaseBills.eInvoice.card.check'),
      value: t(`purchaseBills.eInvoice.status.${receipt.status}`),
    },
    total !== null && { label: t('purchaseBills.eInvoice.review.total'), value: formatCurrency(total) },
    { label: t('purchaseBills.eInvoice.card.ourTotal'), value: formatCurrency(ourTotal ?? invoice.total_amount) },
    { label: t('purchaseBills.eInvoice.card.openLines'), value: String(openLines) },
    invoice.total_difference_reason && {
      label: t('purchaseBills.eInvoice.card.reason'),
      value: invoice.total_difference_reason,
    },
  ].filter((row) => Boolean(row)) as { label: string; value: string }[]

  return (
    <section
      className="bg-card rounded-lg border p-4 space-y-4"
      aria-label={t('purchaseBills.eInvoice.title')}
      data-testid="purchase-bill-e-invoice"
    >
      <h2 className="text-lg font-semibold">{t('purchaseBills.eInvoice.title')}</h2>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
        {rows.map((row) => (
          <div key={row.label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{row.label}</dt>
            <dd className="break-words text-sm font-medium">{row.value}</dd>
          </div>
        ))}
      </dl>
      <EInvoicePaymentNotice invoice={invoice} />
      {receipt && (
        <BillEInvoiceDownloads billId={invoice.id} billNumber={invoice.vendor_invoice_number} receipt={receipt} />
      )}
    </section>
  )
}
