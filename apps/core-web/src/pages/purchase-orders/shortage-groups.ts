import type { PartsShortage, Vendor } from '@/api/types'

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

/** Parses a unit-cost input (comma or dot); null when it is empty, negative or not a number. */
export function parseUnitCost(raw: string): number | null {
  const value = Number(raw.trim().replace(',', '.'))
  return raw.trim() !== '' && Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null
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
