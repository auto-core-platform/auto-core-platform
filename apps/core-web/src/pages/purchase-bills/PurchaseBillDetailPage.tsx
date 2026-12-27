import { useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { usePurchaseInvoice } from '@/api/usePurchaseInvoices'
import { PurchaseBillForm } from '@/components/purchase-bills/PurchaseBillForm'
import { useOpenNextBill } from '@/features/purchase-bills/hooks/useBillKeyboardFlow'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { DetailSkeleton } from '@/components/ui/skeleton-presets'
import { PurchaseBillDetailView } from './PurchaseBillDetailView'
import { PurchaseBillBackLink } from './PurchaseBillBackLink'

export default function PurchaseBillDetailPage() {
    const { t } = useTranslation('finance')
    useEffect(() => {
        void ensureNamespaceLoaded('finance')
    }, [])

    const { id } = useParams<{ id: string }>()
    const navigate = useNavigate()
    const openNextBill = useOpenNextBill()
    const canUpdate = can(useAccess(), 'purchase.invoice.update')
    const { data: invoice, isLoading, error } = usePurchaseInvoice(id || '')
    useDocumentTitle(invoice?.vendor_invoice_number)
    if (isLoading) {
        return <DetailSkeleton label={t('purchaseBills.detail.loading')} />
    }

    if (error || !invoice) {
        return (
            <div className="p-6">
                <PurchaseBillBackLink />
                <Empty className="mt-4">
                    <EmptyDescription className="text-destructive">{t('purchaseBills.detail.loadFailed')}</EmptyDescription>
                </Empty>
            </div>
        )
    }

    if (invoice.status === 'DRAFT' && canUpdate) {
        return (
            <PurchaseBillForm 
                initialData={invoice} 
                onSuccess={(posted, after) => after === 'next' && openNextBill(posted)} 
                onCancel={() => navigate('/purchase-bills')} 
            />
        )
    }

    return <PurchaseBillDetailView key={invoice.id} invoice={invoice} />
}
