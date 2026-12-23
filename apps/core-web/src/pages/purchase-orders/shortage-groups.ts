import type { PartsShortage } from '@/api/types'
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

/** Parses a unit-cost input in German or English style ("1.234,50" = 1234.5); null when empty, negative or malformed. */
export function parseUnitCost(raw: string): number | null {
  return parseEuroInput(raw)
}

/** AUT-2757: the backend checks the brand of the article, not of the vehicle; an article without a brand fits every vendor. */
export function carriesAllBrands(vendorBrandIds: number[], requiredBrandIds: number[]) {
  return requiredBrandIds.every((id) => vendorBrandIds.includes(id))
}

export function articleBrandIds(shortages: PartsShortage[]): number[] {
  return [...new Set(shortages.map((shortage) => shortage.catalogItemBrandId).filter((id): id is number => id != null))]
}

/** Parts to name when no vendor carries them all: those no vendor carries, else every part with a brand. */
export function blockingShortages(shortages: PartsShortage[]): PartsShortage[] {
  const branded = shortages.filter((shortage) => shortage.catalogItemBrandId != null)
  const unserved = branded.filter((shortage) => !shortage.brandHasVendor)
  return unserved.length > 0 ? unserved : branded
}

export type VendorChoice = { id: string; name: string; brandIds: number[] }

/** AUT-2782: of the fitting vendors, the one the selected parts were last ordered from. */
export function lastUsedVendor(shortages: PartsShortage[], requiredBrandIds: number[]): VendorChoice | null {
  const uses = shortages
    .flatMap((shortage) => shortage.vendorHistory)
    .filter((use) => carriesAllBrands(use.brandIds, requiredBrandIds))
    .sort((a, b) => Date.parse(b.lastOrderedAt) - Date.parse(a.lastOrderedAt))
  return uses.length > 0 ? { id: uses[0].vendorId, name: uses[0].vendorName, brandIds: uses[0].brandIds } : null
}

/** AUT-2782: the vendor's last price for the part, else the article's cost price. */
export function suggestedCost(shortage: PartsShortage, vendorId: string): string {
  const last = shortage.vendorCosts.find((cost) => cost.vendorId === vendorId)
  return last?.unitCost ?? shortage.suggestedUnitCost ?? ''
}
