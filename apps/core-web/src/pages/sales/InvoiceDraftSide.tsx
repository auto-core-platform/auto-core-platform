import type { Invoice } from '@/api/types'
import { DownPaymentsCard } from '@/components/down-payments/DownPaymentsCard'
import { InvoiceEInvoiceCard } from '@/components/e-invoice/InvoiceEInvoiceCard'
import { RecipientUidHint } from '@/components/sales/RecipientUidHint'
import { TaxCaseCard } from '@/components/tax-case/TaxCaseCard'
import { mayNeedTaxCase } from '@/components/tax-case/tax-case-state'
import { isFreeInvoice } from './free-invoice'
import { useInvoiceDraft } from './invoice-draft-context'
import { InvoiceDraftOrderNumber } from './InvoiceDraftOrderNumber'
import { InvoiceInternalNote, invoiceCustomerNote, invoiceInternalNote } from './InvoiceInternalNote'

/** AUT-3338: the paid down payments of the order are deducted when the draft is issued. */
function DraftDownPayments({ invoice }: { invoice: Invoice }) {
  // A free invoice has no order that could carry down payments (AUT-3333).
  if (!invoice.sales_order_id || isFreeInvoice(invoice)) return null
  return <DownPaymentsCard compact source={{ salesOrderId: invoice.sales_order_id }} canRequest={false} />
}

/** The remark that is printed on the invoice. */
export function InvoiceDraftCustomerNote() {
  const { invoice, autosave, readOnly, buildPayload, draftNotesRef } = useInvoiceDraft()
  return (
    <InvoiceInternalNote
      kind="customer"
      invoiceId={invoice.id}
      note={invoiceCustomerNote(invoice)}
      buildPayload={buildPayload}
      draftNotesRef={draftNotesRef}
      coverUnsaved={autosave.coverUnsaved}
      readOnly={readOnly}
    />
  )
}

/** Beside the lines, what holds back the invoice first. What has nothing to say leaves no line. */
export function InvoiceDraftSide() {
  const { invoice, editor, autosave, readOnly, buildPayload } = useInvoiceDraft()
  return (
    <>
      <RecipientUidHint invoice={invoice} customer={editor.customer} totals={editor.totals} />
      <InvoiceDraftOrderNumber />
      <DraftDownPayments invoice={invoice} />
      <TaxCaseCard
        target={{ kind: 'invoice', id: invoice.id }}
        version={invoice.updatedAt}
        disabled={readOnly}
        relevant={mayNeedTaxCase(invoice.customer, invoice.tax_case)}
      />
      <InvoiceEInvoiceCard invoiceId={invoice.id} customerId={editor.customer?.id} disabled={readOnly} />
      <InvoiceInternalNote
        invoiceId={invoice.id}
        note={invoiceInternalNote(invoice)}
        buildPayload={buildPayload}
        coverUnsaved={autosave.coverUnsaved}
        readOnly={readOnly}
      />
    </>
  )
}

