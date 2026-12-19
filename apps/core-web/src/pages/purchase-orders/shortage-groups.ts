import type { PartsShortage } from '@/api/types'

export type ShortageGroup = {
  /** Vehicle-make brand the requisition sheet is raised for; null when the make is not mapped to a brand. */
  brandId: number | null
  make: string
  shortages: PartsShortage[]
}

/** Lines the purchase flow can order: a catalog article and a brand are both required by the API. */
export function isOrderable(shortage: PartsShortage) {
  return Boolean(shortage.catalogItemId) && shortage.vehicleMakeBrandId != null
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
    const key = `${shortage.vehicleMakeBrandId ?? 'none'}:${shortage.vehicleMake}`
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
