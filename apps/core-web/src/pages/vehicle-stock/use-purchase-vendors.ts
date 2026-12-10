import { useVendors } from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { selectableVendors } from '@/lib/selectable-vendors'

/** Vendors of the purchase vendor picker: active ones plus the vendor of the purchase, even if deactivated since (AUT-1835). */
export function usePurchaseVendors(selectedVendorId: string): Vendor[] {
  const { data } = useVendors({ page: 1, pageSize: 50, filters: [] }, { includeInactive: true })
  return selectableVendors(data?.data ?? [], selectedVendorId)
}
