import { useState } from 'react'
import type { CounterDemandLine } from '@/api/counter-parts'
import { useFittingVendors, type ShortageVendor } from '@/pages/purchase-orders/use-shortage-vendor'
import type { VendorChoice } from '@/pages/purchase-orders/shortage-groups'

/** The vendor of a counter order: preselected when only one carries every part's brand (AUT-4351: any can be chosen). */
export function useCounterVendor(lines: CounterDemandLine[]): ShortageVendor {
  const brandIds = [...new Set(lines.flatMap((line) => line.brandId ?? []))]
  const fitting = useFittingVendors(brandIds, '')
  const [picked, setPicked] = useState<VendorChoice | null>(null)
  const all = useFittingVendors([], '')
  const only = fitting.current && fitting.total === 1 ? fitting.matches[0] : null
  return {
    brandIds,
    vendor: picked ?? only ?? null,
    choose: setPicked,
    loaded: fitting.loaded && all.loaded,
    failed: fitting.failed || all.failed,
    hasVendors: all.total > 0,
    noFit: brandIds.length > 0 && fitting.current && fitting.total === 0,
  }
}
