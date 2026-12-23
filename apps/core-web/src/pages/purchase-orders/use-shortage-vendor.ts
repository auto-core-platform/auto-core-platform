import type { PartsShortage, Vendor } from '@/api/types'
import { useVendors } from '@/api/vendors'
import { articleBrandIds, carriesAllBrands, lastUsedVendor, type VendorChoice } from './shortage-groups'

const PAGE_SIZE = 20

export function toChoice(vendor: Vendor): VendorChoice {
  return { id: vendor.id, name: vendor.name, brandIds: (vendor.supportedBrands ?? []).map((brand) => brand.id) }
}

/** Active vendors that carry every brand, searched on the server so none is cut off by a page limit (AUT-2782). */
export function useFittingVendors(brandIds: number[], search: string) {
  const filters = brandIds.length > 0 ? [{ field: 'requiredBrandIds', value: [...brandIds].sort((a, b) => a - b).join(',') }] : []
  const query = useVendors({ page: 1, pageSize: PAGE_SIZE, search: search || undefined, filters })
  return {
    matches: (query.data?.data ?? []).map(toChoice),
    total: query.data?.meta?.total ?? query.data?.data.length ?? 0,
    loaded: query.data !== undefined,
    /** False while the answer for another brand set is still shown. */
    current: query.data !== undefined && !query.isPlaceholderData,
    failed: query.isError,
  }
}

/**
 * The vendor of one card: the requested one (the queue's proposal or the user's choice) while it fits,
 * else the one last used for the parts, else the only fitting one (AUT-2782).
 */
export function useShortageVendor(selected: PartsShortage[], requested: VendorChoice | null, choose: (vendor: VendorChoice) => void) {
  const brandIds = articleBrandIds(selected)
  const fitting = useFittingVendors(brandIds, '')
  const kept = requested && carriesAllBrands(requested.brandIds, brandIds) ? requested : null
  const only = fitting.current && fitting.total === 1 ? fitting.matches[0] : null
  return {
    brandIds,
    vendor: kept ?? lastUsedVendor(selected, brandIds) ?? only ?? null,
    choose,
    loaded: fitting.loaded,
    failed: fitting.failed,
    hasVendors: fitting.total > 0,
    noFit: brandIds.length > 0 && fitting.current && fitting.total === 0,
  }
}

export type ShortageVendor = ReturnType<typeof useShortageVendor>
