import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { PurchaseBillForm } from '@/components/purchase-bills/PurchaseBillForm'
import { usePurchaseInvoice } from '@/api/usePurchaseInvoices'
import { useVendor } from '@/api/vendors'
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

function NewPurchaseBill({ formId }: { formId: string }) {
    const navigate = useNavigate()
    const [searchParams] = useSearchParams()
    const vendorIdParam = searchParams.get('vendorId') ?? ''
    const poIdParam = searchParams.get('poId') ?? ''
    // AUT-2585: the vendor is fetched by id (not found in the first list page); an unknown or foreign id leaves the field empty.
    const { data: presetVendor, isLoading } = useVendor(vendorIdParam)
    const presetVendorId = presetVendor && presetVendor.is_active !== false ? presetVendor.id : ''
    const { redirectId, draft, reload, handleDraftCreated } = useAutomaticDraft(formId)

    const handleSuccess = (invoice: PurchaseInvoice) => {
        navigate(`/purchase-bills/${invoice.id}`)
    }

    if (redirectId) return <Navigate to={`/purchase-bills/${redirectId}`} replace />
    if (vendorIdParam && isLoading) return null

    return (
        <PurchaseBillForm
            initialData={draft}
            initialVendorId={presetVendorId}
            initialReceiptId={presetVendorId ? poIdParam : ''}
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
