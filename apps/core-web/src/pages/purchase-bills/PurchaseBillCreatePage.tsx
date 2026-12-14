import { useNavigate, useSearchParams } from 'react-router-dom'
import { PurchaseBillForm } from '@/components/purchase-bills/PurchaseBillForm'
import { useVendors } from '@/api/vendors'
import type { PurchaseInvoice, Vendor } from '@/api/types'

function resolvePresetVendorId(vendorIdParam: string, vendors: Vendor[]): string {
    return vendors.find((vendor) => vendor.id === vendorIdParam)?.id ?? ''
}

export default function PurchaseBillCreatePage() {
    const navigate = useNavigate()
    const [searchParams] = useSearchParams()
    const vendorIdParam = searchParams.get('vendorId') ?? ''
    const poIdParam = searchParams.get('poId') ?? ''
    const { data: vendorsResponse, isLoading } = useVendors(undefined, { enabled: Boolean(vendorIdParam) })
    const vendors = (Array.isArray(vendorsResponse) ? vendorsResponse : vendorsResponse?.data ?? []) as Vendor[]
    // Only a vendor of this tenant (present in the vendor list) is preselected; anything else leaves the field empty.
    const presetVendorId = resolvePresetVendorId(vendorIdParam, vendors)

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
