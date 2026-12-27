import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { PurchaseBillForm } from '@/components/purchase-bills/PurchaseBillForm'
import { usePurchaseInvoice } from '@/api/usePurchaseInvoices'
import { useVendor } from '@/api/vendors'
import { postDraftState, useOpenNextBill, type BillNavigationState } from '@/features/purchase-bills/hooks/useBillKeyboardFlow'
import type { PurchaseBillAfterSubmit } from '@/features/purchase-bills/hooks/usePurchaseBillForm'
import type { PurchaseInvoice } from '@/api/types'

/** AUT-3262: the draft the form created by itself. It stays on this page, so typing is not interrupted. */
function useAutomaticDraft(formId: string) {
    const [searchParams, setSearchParams] = useSearchParams()
    // A reload (or back/forward) after the automatic draft opens that bill.
    const [reopenedDraftId] = useState(() => searchParams.get('draft'))
    const [created, setCreated] = useState<PurchaseInvoice>()
    const { data: saved, refetch } = usePurchaseInvoice(created?.id ?? '')
    const navigate = useNavigate()
    const mounted = useRef(true)
    useEffect(() => {
        mounted.current = true
        return () => {
            mounted.current = false
        }
    }, [])

    const handleDraftCreated = (invoice: PurchaseInvoice) => {
        // The user left while it was being created: the late answer must not pull them back.
        if (!mounted.current) return
        setCreated(invoice)
        setSearchParams({ draft: invoice.id }, { replace: true, state: { formId } })
    }

    const draft = created && (saved ?? created)
    // Also a draft that was posted or returned meanwhile belongs on its own page.
    const redirectId = reopenedDraftId ?? (saved && saved.status !== 'DRAFT' ? saved.id : null)
    // AUT-3259: after a save conflict the stored bill is fetched and opened on its own page.
    const reload = () => void refetch().then(() => navigate(`/purchase-bills/${draft?.id}`, { replace: true }))

    return { redirectId, draft, reload, handleDraftCreated }
}

/** Where the page goes after a manual create or a post. */
function useCreatedBillNavigation() {
    const navigate = useNavigate()
    const openNextBill = useOpenNextBill()

    return (invoice: PurchaseInvoice, after?: PurchaseBillAfterSubmit) => {
        // AUT-3261: the automatic draft can be posted right here.
        if (after === 'next') return openNextBill(invoice)
        navigate(`/purchase-bills/${invoice.id}`, after === 'post' ? { state: postDraftState } : undefined)
    }
}

/** AUT-2585: the vendor is fetched by id (not found in the first list page); an unknown or foreign id leaves the field empty. */
function usePresetVendor(vendorIdParam: string) {
    const { data: presetVendor, isLoading } = useVendor(vendorIdParam)
    return {
        presetVendorId: presetVendor && presetVendor.is_active !== false ? presetVendor.id : '',
        isWaiting: Boolean(vendorIdParam) && isLoading,
    }
}

function NewPurchaseBill({ formId }: { formId: string }) {
    const navigate = useNavigate()
    const [searchParams] = useSearchParams()
    const carried = useLocation().state as BillNavigationState | null
    const poIdParam = searchParams.get('poId') ?? ''
    const { presetVendorId, isWaiting } = usePresetVendor(searchParams.get('vendorId') ?? '')
    const { redirectId, draft, reload, handleDraftCreated } = useAutomaticDraft(formId)

    const handleSuccess = useCreatedBillNavigation()

    if (redirectId) return <Navigate to={`/purchase-bills/${redirectId}`} replace />
    if (isWaiting) return null

    return (
        <PurchaseBillForm
            initialData={draft}
            initialVendorId={presetVendorId}
            initialReceiptId={presetVendorId ? poIdParam : ''}
            initialInvoiceDate={carried?.invoiceDate}
            onSuccess={handleSuccess}
            onDraftCreated={handleDraftCreated}
            onReload={reload}
            onCancel={() => navigate('/purchase-bills')}
        />
    )
}

export default function PurchaseBillCreatePage() {
    const location = useLocation()
    // A new visit of "new bill" starts an empty form; putting the draft into the address keeps this one.
    const formId = (location.state as { formId?: string } | null)?.formId ?? location.key
    return <NewPurchaseBill key={formId} formId={formId} />
}
