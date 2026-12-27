import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { PurchaseBillForm } from '@/components/purchase-bills/PurchaseBillForm'
import { usePurchaseInvoice } from '@/api/usePurchaseInvoices'
import { useVendor } from '@/api/vendors'
import type { PurchaseInvoice } from '@/api/types'

function NewPurchaseBill({ formId }: { formId: string }) {
    const navigate = useNavigate()
    const [searchParams, setSearchParams] = useSearchParams()
    const vendorIdParam = searchParams.get('vendorId') ?? ''
    const poIdParam = searchParams.get('poId') ?? ''
    // AUT-2585: the vendor is fetched by id (not found in the first list page); an unknown or foreign id leaves the field empty.
    const { data: presetVendor, isLoading } = useVendor(vendorIdParam)
    const presetVendorId = presetVendor && presetVendor.is_active !== false ? presetVendor.id : ''
    // AUT-3262: a reload (or back/forward) after the automatic draft opens that bill.
    const [reopenedDraftId] = useState(() => searchParams.get('draft'))
    // The automatic draft stays on this page, so typing is not interrupted by a page change.
    const [created, setCreated] = useState<PurchaseInvoice>()
    const { data: saved } = usePurchaseInvoice(created?.id ?? '')

    const handleSuccess = (invoice: PurchaseInvoice) => {
        navigate(`/purchase-bills/${invoice.id}`)
    }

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

    if (reopenedDraftId) return <Navigate to={`/purchase-bills/${reopenedDraftId}`} replace />
    if (vendorIdParam && isLoading) return null

    return (
        <PurchaseBillForm
            initialData={created && (saved ?? created)}
            initialVendorId={presetVendorId}
            initialReceiptId={presetVendorId ? poIdParam : ''}
            onSuccess={handleSuccess}
            onDraftCreated={handleDraftCreated}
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
