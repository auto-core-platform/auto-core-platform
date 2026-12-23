import type { PartsShortage, Vendor } from '@/api/types'
import { parseEuroInput } from '@/lib/euro-input'
import { formatLocalDateInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n'

export type ShortageGroup = {
  /** Vehicle-make brand the requisition sheet is raised for; null when the make is not linked to a brand (still orderable). */
  brandId: number | null
  make: string
  shortages: PartsShortage[]
}

/** Lines the purchase flow can order: a catalog article is required; the vehicle-make brand is optional (AUT-2780). */
export function isOrderable(shortage: PartsShortage) {
  return Boolean(shortage.catalogItemId)
}

/** Stable key of a group or pending requisition: brand id (or none) plus make name. */
export function shortageGroupKey(brandId: number | null, make: string) {
  return `${brandId ?? 'none'}:${make}`
}

/** The free stock of the active site already covers the whole shortage: no reason to buy it again. */
export function isCoveredByStock(shortage: PartsShortage) {
  return Number(shortage.freeQuantity) >= Number(shortage.shortageQuantity)
}

/** Open stock transfers of the order already bring the whole shortage: no reason to buy it either (AUT-3545). */
export function isCoveredByTransfer(shortage: PartsShortage) {
  const expected = shortage.openTransfers.reduce((sum, transfer) => sum + Number(transfer.quantity), 0)
  return expected >= Number(shortage.shortageQuantity)
}

/** The appointment day as "needed by" date of a transfer; empty when there is none or it is past. */
export function transferNeededBy(scheduledStartAt: string | null, now: Date = new Date()): string {
  if (!scheduledStartAt) return ''
  const day = formatLocalDateInZone(new Date(scheduledStartAt), DEFAULT_TIME_ZONE)
  return day >= formatLocalDateInZone(now, DEFAULT_TIME_ZONE) ? day : ''
}

/** One bin alone covers the shortage, so it can be reserved in one step. */
export function canReserveFromStock(shortage: PartsShortage) {
  return Boolean(shortage.catalogItemId) && shortage.reserveLocationId != null
}

/** One group per vehicle make, in first-seen order; lines keep their server order. */
export function groupShortagesByMake(shortages: PartsShortage[]): ShortageGroup[] {
  const groups = new Map<string, ShortageGroup>()
  for (const shortage of shortages) {
    const key = shortageGroupKey(shortage.vehicleMakeBrandId ?? null, shortage.vehicleMake)
    const group = groups.get(key)
    if (group) {
      group.shortages.push(shortage)
    } else {
      groups.set(key, { brandId: shortage.vehicleMakeBrandId ?? null, make: shortage.vehicleMake, shortages: [shortage] })
    }
  }
  return [...groups.values()]
}

/** Mirrors MAX_PURCHASE_ORDER_UNIT_COST in core-api (purchase/purchase-order-limits.ts). */
const MAX_UNIT_COST = 99999.99

/** Parses a unit-cost input in German or English style ("1.234,50" = 1234.5); null when empty, malformed or outside 0–99999.99. */
export function parseUnitCost(raw: string): number | null {
  const value = parseEuroInput(raw)
  return value === null || value > MAX_UNIT_COST ? null : value
}

const carriesBrand = (vendor: Vendor, brandId: number) => (vendor.supportedBrands ?? []).some((brand) => brand.id === brandId)

/** AUT-2757: the backend checks the brand of the article, not of the vehicle; an article without a brand fits every vendor. */
export function vendorsForBrands(vendors: Vendor[], brandIds: number[]): Vendor[] {
  return vendors.filter((vendor) => brandIds.every((id) => carriesBrand(vendor, id)))
}

export function articleBrandIds(shortages: PartsShortage[]): number[] {
  return [...new Set(shortages.map((shortage) => shortage.catalogItemBrandId).filter((id): id is number => id != null))]
}

/** Parts to name when no vendor carries them all: those no vendor carries, else every part with a brand. */
export function blockingShortages(vendors: Vendor[], shortages: PartsShortage[]): PartsShortage[] {
  const branded = shortages.filter((shortage) => shortage.catalogItemBrandId != null)
  const unserved = branded.filter((shortage) => !vendors.some((vendor) => carriesBrand(vendor, shortage.catalogItemBrandId ?? -1)))
  return unserved.length > 0 ? unserved : branded
}
