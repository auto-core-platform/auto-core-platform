import { useNavigate, useSearchParams } from 'react-router-dom'
import { PurchaseBillForm } from '@/components/purchase-bills/PurchaseBillForm'
import { useVendor } from '@/api/vendors'
import type { PurchaseInvoice } from '@/api/types'

export default function PurchaseBillCreatePage() {
    const navigate = useNavigate()
    const [searchParams] = useSearchParams()
    const vendorIdParam = searchParams.get('vendorId') ?? ''
    const poIdParam = searchParams.get('poId') ?? ''
    // AUT-2585: the vendor is fetched by id (not found in the first list page); an unknown or foreign id leaves the field empty.
    const { data: presetVendor, isLoading } = useVendor(vendorIdParam)
    const presetVendorId = presetVendor && presetVendor.is_active !== false ? presetVendor.id : ''

    const handleSuccess = (invoice: PurchaseInvoice) => {
        navigate(`/purchase-bills/${invoice.id}`)
    }

    if (vendorIdParam && isLoading) return null

    return (
        <PurchaseBillForm
            initialVendorId={presetVendorId}
            initialReceiptId={presetVendorId ? poIdParam : ''}
            onSuccess={handleSuccess}
            onCancel={() => navigate('/purchase-bills')}
        />
    )
}
