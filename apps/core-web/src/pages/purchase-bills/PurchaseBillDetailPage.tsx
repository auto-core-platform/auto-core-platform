import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { usePurchaseInvoice } from '@/api/usePurchaseInvoices'
import { Button } from '@/components/ui/button'
import { ArrowLeft, CheckCircle2 } from 'lucide-react'
import { PurchaseBillForm } from '@/components/purchase-bills/PurchaseBillForm'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { PurchaseBillSummaryCard } from './PurchaseBillSummaryCard'
import { PurchaseBillPaymentDialog } from './PurchaseBillPaymentDialog'
import { PurchaseBillPaymentsSection } from './PurchaseBillPaymentsSection'

export default function PurchaseBillDetailPage() {
    const { t } = useTranslation('finance')
    useEffect(() => {
        void ensureNamespaceLoaded('finance')
    }, [])

    const { id } = useParams<{ id: string }>()
    const navigate = useNavigate()
    const { data: invoice, isLoading, error } = usePurchaseInvoice(id || '')
    useDocumentTitle(invoice?.vendor_invoice_number)
    const [paymentOpen, setPaymentOpen] = useState(false)

    const handleMarkAsPaid = () => setPaymentOpen(true)

    if (isLoading) {
        return <DetailSkeleton label={t('purchaseBills.detail.loading')} />
    }

    if (error || !invoice) {
        return (
            <div className="p-6">
                <Button variant="outline" onClick={() => navigate('/purchase-bills')}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    {t('actions.backToBills')}
                </Button>
                <Empty className="mt-4">
                    <EmptyDescription className="text-destructive">{t('purchaseBills.detail.loadFailed')}</EmptyDescription>
                </Empty>
            </div>
        )
    }

    if (invoice.status === 'DRAFT') {
        return (
            <PurchaseBillForm 
                initialData={invoice} 
                onSuccess={() => {}} 
                onCancel={() => navigate('/purchase-bills')} 
            />
        )
    }

    return (
        <div className="w-full max-w-4xl mx-auto space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <Button variant="outline" className="max-md:min-h-11" onClick={() => navigate('/purchase-bills')}>
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    {t('actions.backToBills')}
                </Button>

                {invoice.status === 'POSTED' && (
                    <Button
                        variant="default"
                        className="bg-success hover:bg-success/90 max-md:min-h-11"
                        onClick={handleMarkAsPaid}
                    >
                        <CheckCircle2 className="h-4 w-4 mr-2" />
                        {t('actions.markAsPaid')}
                    </Button>
                )}
            </div>

            <PurchaseBillSummaryCard invoice={invoice} />
            <PurchaseBillPaymentsSection invoiceId={invoice.id} payments={invoice.payments ?? []} />
            <PurchaseBillPaymentDialog
                open={paymentOpen}
                onOpenChange={setPaymentOpen}
                invoiceId={invoice.id}
                openAmount={parseFloat(invoice.open_amount)}
            />
        </div>
    )
}
