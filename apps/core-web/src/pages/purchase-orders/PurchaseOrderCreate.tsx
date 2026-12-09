import { useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useVendors } from '@/api/vendors'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import type { Vendor } from '@/api/types'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { usePurchaseOrderDraft } from './usePurchaseOrderDraft'
import { PurchaseOrderVendorPicker } from './PurchaseOrderVendorPicker'
import { rememberVendorId } from './recent-vendors'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'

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
    const { saveStatus, triggerAutoSave, isPending } = usePurchaseOrderDraft()
    const createButtonRef = useRef<HTMLButtonElement>(null)

    useEffect(() => {
        if (selectedVendorId) createButtonRef.current?.focus()
    }, [selectedVendorId])

    const handlePick = (vendor: Vendor) => {
        rememberVendorId(vendor.id)
        setSelectedVendorId(vendor.id)
    }

    const handleCreatePO = () => {
        if (!selectedVendor) return
        triggerAutoSave({ vendorId: selectedVendor.id, vendorName: selectedVendor.name }, { immediate: true })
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
                <PurchaseOrderVendorPicker
                    vendors={vendors}
                    selectedVendorId={selectedVendorId}
                    onPick={handlePick}
                    disabled={isPending}
                />
            )}

            {!isLoading && vendors.length > 0 && (
                <Button
                    ref={createButtonRef}
                    data-action-id={ENTITY_ACTION_IDS.purchaseOrderCreate}
                    className="max-sm:min-h-11 w-full sm:w-auto"
                    onClick={handleCreatePO}
                    disabled={!selectedVendorId || isPending}
                >
                    {isPending ? t('shared.creating') : t('purchaseOrders.create.createButton')}
                </Button>
            )}
        </div>
    )
}
