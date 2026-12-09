import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useVendors } from '@/api/vendors'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import type { Vendor } from '@/api/types'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PageHeader } from '@/components/layout/PageHeader'
import { Skeleton } from '@/components/ui/skeleton'
import { usePurchaseOrderDraft } from './usePurchaseOrderDraft'
import { PurchaseOrderVendorPicker } from './PurchaseOrderVendorPicker'
import { rememberVendorId } from './recent-vendors'

export default function PurchaseOrderCreate() {
    const { t } = useTranslation('finance')
    const { t: tCommon } = useTranslation('common')
    useEffect(() => {
        void ensureNamespaceLoaded('finance')
    }, [])

    const [searchParams] = useSearchParams()
    const { data: vendorsResponse, isLoading } = useVendors()
    const vendors: Vendor[] = vendorsResponse?.data ?? []

    const vendorIdFromParams = searchParams.get('vendorId') ?? ''
    const initialVendorExists = vendors.some((v) => v.id === vendorIdFromParams)
    const [selectedVendorId, setSelectedVendorId] = useState<string>(initialVendorExists ? vendorIdFromParams : '')

    const selectedVendor = vendors.find((vendor) => vendor.id === selectedVendorId)
    const { saveStatus, triggerAutoSave, isPending } = usePurchaseOrderDraft(
        selectedVendorId,
        selectedVendor?.name ?? '',
    )

    const handlePick = (vendor: Vendor) => {
        rememberVendorId(vendor.id)
        setSelectedVendorId(vendor.id)
        triggerAutoSave({ vendorId: vendor.id, vendorName: vendor.name }, { immediate: true })
    }

    return (
        <div className="space-y-6">
            <PageHeader title={t('purchaseOrders.create.title')} actions={<DocumentSaveIndicator status={saveStatus} />} />

            {isLoading ? (
                <div role="status" aria-busy="true" className="space-y-2">
                    <span className="sr-only">{tCommon('shell.loading')}</span>
                    <Skeleton className="h-11 w-full" />
                    <Skeleton className="h-11 w-full" />
                </div>
            ) : (
                <PurchaseOrderVendorPicker vendors={vendors} onPick={handlePick} disabled={isPending} />
            )}
        </div>
    )
}
