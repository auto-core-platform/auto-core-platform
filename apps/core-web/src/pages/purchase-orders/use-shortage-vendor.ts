import type { Vendor } from '@/api/types'
import { useVendors } from '@/api/vendors'
import { articleBrandIds, lastUsedVendor, type ProposalLine, type VendorChoice } from './shortage-groups'

const PAGE_SIZE = 20

export function toChoice(vendor: Vendor): VendorChoice {
  return { id: vendor.id, name: vendor.name, brandIds: (vendor.supportedBrands ?? []).map((brand) => brand.id) }
}

/** Active vendors that carry every brand (or have none assigned), searched on the server so none is cut off by a page limit (AUT-2782). */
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
 * The vendor of one card: the requested one (the queue's proposal or the user's choice),
 * else the one last used for the parts, else the only fitting one (AUT-2782).
 * Any vendor can be chosen; another brand is confirmed when ordering (AUT-4351).
 */
export function useShortageVendor(selected: ProposalLine[], requested: VendorChoice | null, choose: (vendor: VendorChoice) => void) {
  const brandIds = articleBrandIds(selected)
  const fitting = useFittingVendors(brandIds, '')
  const all = useFittingVendors([], '')
  const only = fitting.current && fitting.total === 1 ? fitting.matches[0] : null
  return {
    brandIds,
    vendor: requested ?? lastUsedVendor(selected, brandIds) ?? only ?? null,
    choose,
    loaded: fitting.loaded && all.loaded,
    failed: fitting.failed || all.failed,
    hasVendors: all.total > 0,
    noFit: brandIds.length > 0 && fitting.current && fitting.total === 0,
  }
}

export type ShortageVendor = ReturnType<typeof useShortageVendor>
