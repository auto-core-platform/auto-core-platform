import { useState } from 'react'
import type { CounterDemandLine } from '@/api/counter-parts'
import { useFittingVendors, type ShortageVendor } from '@/pages/purchase-orders/use-shortage-vendor'
import { carriesAllBrands, type VendorChoice } from '@/pages/purchase-orders/shortage-groups'

/** The vendor of a counter order: one that carries every part's brand; preselected when only one does. */
export function useCounterVendor(lines: CounterDemandLine[]): ShortageVendor {
  const brandIds = [...new Set(lines.flatMap((line) => line.brandId ?? []))]
  const fitting = useFittingVendors(brandIds, '')
  const [picked, setPicked] = useState<VendorChoice | null>(null)
  const kept = picked && carriesAllBrands(picked.brandIds, brandIds) ? picked : null
  const only = fitting.current && fitting.total === 1 ? fitting.matches[0] : null
  return {
    brandIds,
    vendor: kept ?? only ?? null,
    choose: setPicked,
    loaded: fitting.loaded,
    failed: fitting.failed,
    hasVendors: fitting.total > 0,
    noFit: brandIds.length > 0 && fitting.current && fitting.total === 0,
  }
}
