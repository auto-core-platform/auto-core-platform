import { useEffect, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useVendor, useVendors } from '@/api/vendors'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import type { Vendor } from '@/api/types'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { usePurchaseOrderDraft } from './usePurchaseOrderDraft'
import type { PurchaseOrderCreateErrorState } from './usePurchaseOrderPendingCreate'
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

/** AUT-3704: says right above the create button who the order goes to. */
function SelectedVendorName({ vendor }: { vendor: Vendor | undefined }) {
    const { t } = useTranslation('finance')
    if (!vendor) return null
    return (
        <p className="text-sm font-medium break-words" data-testid="po-create-vendor">
            {t('purchaseOrders.create.selectedVendor', { name: vendor.name })}
        </p>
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

/**
 * AUT-2585: a vendor from `?vendorId=` is fetched by id (it may sit beyond the first list page) and put into the picker
 * list; an inactive one is not preselected. It never creates by itself.
 */
function useVendorsWithPreset(listed: Vendor[], vendorId: string) {
    const { data: fetched, isLoading } = useVendor(vendorId)
    const presetVendor = fetched?.is_active === false ? undefined : fetched
    const missing = presetVendor && !listed.some((v) => v.id === presetVendor.id)
    return { vendors: missing ? [presetVendor, ...listed] : listed, presetVendor, presetLoading: isLoading }
}

/** The refusal of the create that "Bearbeiten" came from, if any. */
function CreateRefusal() {
    const state = useLocation().state as Partial<PurchaseOrderCreateErrorState> | null
    if (!state?.createError) return null
    return (
        <p role="alert" className="text-sm text-destructive" data-testid="po-create-refused">
            {state.createError}
        </p>
    )
}

export default function PurchaseOrderCreate() {
    const { t } = useTranslation('finance')
    useEffect(() => {
        void ensureNamespaceLoaded('finance')
    }, [])

    const [searchParams] = useSearchParams()
    const { data: vendorsResponse, isLoading } = useVendors()
    const { vendors, presetVendor, presetLoading } = useVendorsWithPreset(vendorsResponse?.data ?? [], searchParams.get('vendorId') ?? '')
    const [chosenVendorId, setSelectedVendorId] = useState<string>('')
    const selectedVendorId = chosenVendorId || presetVendor?.id || ''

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

            <CreateRefusal />

            {isLoading || presetLoading ? (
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
                        <div className="space-y-2">
                            <SelectedVendorName vendor={selectedVendor} />
                            <CreateButton vendorId={selectedVendorId} isPending={isPending} onCreate={handleCreatePO} />
                        </div>
                    )}
                </>
            )}
        </div>
    )
}
