import type { PartsShortage } from '@/api/types'
import { parseEuroInput } from '@/lib/euro-input'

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

/** Parses a unit-cost input in German or English style ("1.234,50" = 1234.5); null when empty, negative or malformed. */
export function parseUnitCost(raw: string): number | null {
  return parseEuroInput(raw)
}
