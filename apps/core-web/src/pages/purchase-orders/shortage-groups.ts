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

/** Parses a unit-cost input in German or English style ("1.234,50" = 1234.5); null when empty, negative or malformed. */
export function parseUnitCost(raw: string): number | null {
  return parseEuroInput(raw)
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

export type VendorShortageGroup = {
  /** Null: no vendor can be proposed for these lines. */
  vendorId: string | null
  shortages: PartsShortage[]
}

const fits = (vendor: Vendor, shortage: PartsShortage) => shortage.catalogItemBrandId == null || carriesBrand(vendor, shortage.catalogItemBrandId)

/**
 * One vendor per orderable line (AUT-2781), so that as few orders as possible arise: the server's candidates first
 * (last ordered from, article listing), then the vendor that carries most of the remaining branded parts. A part
 * without a brand joins the vendor with most lines; it is never assigned to one of several vendors at random.
 */
export function suggestVendors(shortages: PartsShortage[], vendors: Vendor[]): Map<string, string> {
  const active = vendors.filter((vendor) => vendor.is_active !== false).sort((a, b) => a.name.localeCompare(b.name))
  const suggestions = new Map<string, string>()
  const lineCounts = new Map<string, number>()
  const assign = (shortage: PartsShortage, vendor: Vendor) => {
    suggestions.set(shortage.workshopTaskLineItemId, vendor.id)
    lineCounts.set(vendor.id, (lineCounts.get(vendor.id) ?? 0) + 1)
  }
  const assigned = (vendor: Vendor) => lineCounts.get(vendor.id) ?? 0
  let open: PartsShortage[] = []
  for (const shortage of shortages.filter(isOrderable)) {
    const known = (shortage.suggestedVendorIds ?? [])
      .map((id) => active.find((vendor) => vendor.id === id && fits(vendor, shortage)))
      .find(Boolean)
    if (known) assign(shortage, known)
    else open.push(shortage)
  }

  let branded = open.filter((shortage) => shortage.catalogItemBrandId != null)
  open = open.filter((shortage) => shortage.catalogItemBrandId == null)
  while (branded.length > 0) {
    const covered = (vendor: Vendor) => branded.filter((shortage) => fits(vendor, shortage)).length
    const best = [...active].sort((a, b) => covered(b) - covered(a) || assigned(b) - assigned(a))[0]
    if (!best || covered(best) === 0) break
    for (const shortage of branded.filter((line) => fits(best, line))) assign(shortage, best)
    branded = branded.filter((line) => !fits(best, line))
  }

  const main = [...active].sort((a, b) => assigned(b) - assigned(a))[0]
  if (main && (assigned(main) > 0 || active.length === 1)) {
    for (const shortage of open) assign(shortage, main)
  }
  return suggestions
}

/** One group per vendor in first-seen order; lines without a vendor come last. */
export function groupShortagesByVendor(shortages: PartsShortage[], vendorOf: (shortage: PartsShortage) => string | null): VendorShortageGroup[] {
  const groups = new Map<string | null, PartsShortage[]>()
  for (const shortage of shortages) {
    const vendorId = vendorOf(shortage)
    groups.set(vendorId, [...(groups.get(vendorId) ?? []), shortage])
  }
  return [...groups]
    .sort(([a], [b]) => Number(a === null) - Number(b === null))
    .map(([vendorId, lines]) => ({ vendorId, shortages: lines }))
}
