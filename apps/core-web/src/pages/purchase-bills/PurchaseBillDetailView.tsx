import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, ArrowLeft } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import type { PurchaseInvoice } from '@/api/types'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createPurchaseInvoicePaymentActions } from '@/features/actions/purchase-invoice-payment-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { PurchaseBillCreditControls } from '@/features/vendor-credit-notes/PurchaseBillCreditControls'
import { PurchaseBillCancelControls, PurchaseBillCancelledNotice } from './PurchaseBillCancelSection'
import { PurchaseBillLegalEntityAssign } from '@/features/purchase-bills/components/PurchaseBillLegalEntityField'
import { PurchaseBillDocumentPanel } from '@/features/purchase-bills/components/PurchaseBillDocumentPanel'
import { PurchaseBillPostDraftButton } from './PurchaseBillPostDraftButton'
import { PurchaseBillPaymentDialog } from './PurchaseBillPaymentDialog'
import { PurchaseBillPaymentsSection } from './PurchaseBillPaymentsSection'
import { PurchaseBillSummaryCard } from './PurchaseBillSummaryCard'

/** Posted or paid bill: summary, payment history and the "Zahlung erfassen" action (page button and Cmd+K). */
export function PurchaseBillDetailView({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const [paymentOpen, setPaymentOpen] = useState(false)
    const { record: recordPayment } = useMemo(() => createPurchaseInvoicePaymentActions(t), [t])
    const record = useMemo(
        () => ({
            id: invoice.id,
            status: invoice.status,
            activePaymentCount: (invoice.payments ?? []).filter((payment) => !payment.cancelled_at).length,
        }),
        [invoice.id, invoice.status, invoice.payments],
    )
    const runContext = useMemo(() => ({ open: () => setPaymentOpen(true) }), [])
    usePublishCurrentRecordActions(
        'purchase_bill', record, [recordPayment], runContext, access, invoice.vendor_invoice_number,
    )

    return (
        <div className="w-full max-w-4xl mx-auto space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <Button variant="outline" className="max-md:min-h-11" asChild>
                    <Link to="/purchase-bills">
                        <ArrowLeft className="h-4 w-4 mr-2" />
                        {t('actions.backToBills')}
                    </Link>
                </Button>
                <div className="flex flex-wrap items-center gap-2">
                    <PurchaseBillCancelControls invoice={invoice} />
                    <PurchaseBillPostDraftButton invoice={invoice} />
                    <PurchaseBillCreditControls invoice={invoice} />
                    <RegistryActionButton
                        action={recordPayment}
                        record={record}
                        runContext={runContext}
                        access={access}
                        variant="default"
                        icon={CheckCircle2}
                        className="max-md:min-h-11"
                    />
                </div>
            </div>

            <PurchaseBillSummaryCard invoice={invoice} />
            {invoice.status !== 'CANCELLED' && (
                <PurchaseBillLegalEntityAssign invoiceId={invoice.id} legalEntityId={invoice.legal_entity_id ?? null} />
            )}
            <PurchaseBillCancelledNotice invoice={invoice} />
            <PurchaseBillDocumentPanel invoice={invoice} editable={false} />
            <PurchaseBillPaymentsSection invoice={invoice} />
            <PurchaseBillPaymentDialog
                open={paymentOpen}
                onOpenChange={setPaymentOpen}
                invoiceId={invoice.id}
                openAmount={parseFloat(invoice.open_amount)}
                terms={{
                    invoiceDate: invoice.invoice_date.slice(0, 10),
                    total: parseFloat(invoice.total_amount),
                    skontoPercent: invoice.skonto_percent == null ? null : parseFloat(invoice.skonto_percent),
                    skontoDeadline: invoice.skonto_deadline ? invoice.skonto_deadline.slice(0, 10) : null,
                    discountUsed: (invoice.payments ?? [])
                        .filter((payment) => !payment.cancelled_at)
                        .reduce((sum, payment) => sum + parseFloat(payment.discount_amount), 0),
                }}
            />
        </div>
    )
}
