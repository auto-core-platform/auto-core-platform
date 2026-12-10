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

function VendorsSkeleton() {
    const { t: tCommon } = useTranslation('common')
    return (
        <div role="status" aria-busy="true" className="space-y-2">
            <span className="sr-only">{tCommon('shell.loading')}</span>
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
        </div>
    )
}

/** Takes focus once a vendor is chosen, so Enter again creates the order. */
function CreateButton({ vendorId, isPending, onCreate }: { vendorId: string; isPending: boolean; onCreate: () => void }) {
    const { t } = useTranslation('finance')
    const ref = useRef<HTMLButtonElement>(null)

    useEffect(() => {
        if (vendorId) ref.current?.focus()
    }, [vendorId])

    return (
        <Button
            ref={ref}
            data-action-id={ENTITY_ACTION_IDS.purchaseOrderCreate}
            className="max-sm:min-h-11 w-full sm:w-auto"
            onClick={onCreate}
            disabled={!vendorId || isPending}
        >
            {isPending ? t('shared.creating') : t('purchaseOrders.create.createButton')}
        </Button>
    )
}

export default function PurchaseOrderCreate() {
    const { t } = useTranslation('finance')
    useEffect(() => {
        void ensureNamespaceLoaded('finance')
    }, [])

    const [searchParams] = useSearchParams()
    const { data: vendorsResponse, isLoading } = useVendors()
    const vendors: Vendor[] = vendorsResponse?.data ?? []

    const vendorIdFromParams = searchParams.get('vendorId') ?? ''
    const [chosenVendorId, setSelectedVendorId] = useState<string>('')
    // A vendor from `?vendorId=` is preselected once the vendors have loaded; it never creates by itself.
    const presetVendorId = vendors.find((v) => v.id === vendorIdFromParams)?.id ?? ''
    const selectedVendorId = chosenVendorId || presetVendorId

    const selectedVendor = vendors.find((vendor) => vendor.id === selectedVendorId)
    const { saveStatus, triggerAutoSave, isPending } = usePurchaseOrderDraft()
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
                <VendorsSkeleton />
            ) : (
                <>
                    <PurchaseOrderVendorPicker
                        vendors={vendors}
                        selectedVendorId={selectedVendorId}
                        onPick={handlePick}
                        disabled={isPending}
                    />
                    {vendors.length > 0 && (
                        <CreateButton vendorId={selectedVendorId} isPending={isPending} onCreate={handleCreatePO} />
                    )}
                </>
            )}
        </div>
    )
}
