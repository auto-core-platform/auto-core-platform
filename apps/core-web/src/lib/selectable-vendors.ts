import type { Vendor } from '@/api/types'

/** Vendors to offer for a new document: inactive ones are left out, except the one already chosen (AUT-1835). */
export function selectableVendors(vendors: Vendor[], selectedId?: string): Vendor[] {
  return vendors.filter((vendor) => vendor.is_active !== false || vendor.id === selectedId)
}
