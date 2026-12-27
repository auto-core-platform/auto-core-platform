import type { PartsShortage } from '@/api/types'
import { formatLocalDateInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n'
import { parseUnitPrice, storedUnitPriceText } from '@/lib/unit-price'

export type ShortageGroup = {
  /** Vehicle-make brand the requisition sheet is raised for; null when the make is not linked to a brand (still orderable). */
  brandId: number | null
  make: string
  shortages: PartsShortage[]
}

/** What the vendor proposal needs of a line: queue shortages and stock refills (AUT-3142) both provide it. */
export type ProposalLine = Pick<
  PartsShortage,
  'workshopTaskLineItemId' | 'catalogItemId' | 'catalogItemBrandId' | 'vendorHistory' | 'suggestedVendorIds'
>

/** Lines the purchase flow can order: a catalog article is required; the vehicle-make brand is optional (AUT-2780). */
export function isOrderable(shortage: ProposalLine) {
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
  const value = parseUnitPrice(raw)
  return value === null || value > MAX_UNIT_COST ? null : value
}

/**
 * AUT-2757: the backend checks the brand of the article, not of the vehicle; an article without a brand fits every vendor.
 * AUT-4351: a vendor without assigned brands carries every brand.
 */
export function carriesAllBrands(vendorBrandIds: number[], requiredBrandIds: number[]) {
  return vendorBrandIds.length === 0 || requiredBrandIds.every((id) => vendorBrandIds.includes(id))
}

export function articleBrandIds(shortages: ProposalLine[]): number[] {
  return [...new Set(shortages.map((shortage) => shortage.catalogItemBrandId).filter((id): id is number => id != null))]
}

/** Parts to name when no vendor carries them all: those no vendor carries, else every part with a brand. */
export function blockingShortages(shortages: PartsShortage[]): PartsShortage[] {
  const branded = shortages.filter((shortage) => shortage.catalogItemBrandId != null)
  const unserved = branded.filter((shortage) => !shortage.brandHasVendor)
  return unserved.length > 0 ? unserved : branded
}

export type VendorChoice = { id: string; name: string; brandIds: number[] }

/** The vendors known to the queue, each once: the listed page plus the ones only an order history or a search named (AUT-2782). */
export function vendorPool(listed: VendorChoice[], shortages: ProposalLine[], picked: VendorChoice[]): VendorChoice[] {
  const history = shortages.flatMap((shortage) => shortage.vendorHistory).map((use) => ({ id: use.vendorId, name: use.vendorName, brandIds: use.brandIds }))
  return [...new Map([...history, ...picked, ...listed].map((vendor) => [vendor.id, vendor])).values()]
}

/** AUT-2782: of the fitting vendors, the one the selected parts were last ordered from. */
export function lastUsedVendor(shortages: ProposalLine[], requiredBrandIds: number[]): VendorChoice | null {
  const uses = shortages
    .flatMap((shortage) => shortage.vendorHistory)
    .filter((use) => carriesAllBrands(use.brandIds, requiredBrandIds))
    .sort((a, b) => Date.parse(b.lastOrderedAt) - Date.parse(a.lastOrderedAt))
  return uses.length > 0 ? { id: uses[0].vendorId, name: uses[0].vendorName, brandIds: uses[0].brandIds } : null
}

/** AUT-2782: the vendor's last price for the part, else the article's cost price. */
export function suggestedCost(shortage: Pick<PartsShortage, 'vendorCosts' | 'suggestedUnitCost'>, vendorId: string): string {
  const last = shortage.vendorCosts.find((cost) => cost.vendorId === vendorId)
  return storedUnitPriceText(last?.unitCost ?? shortage.suggestedUnitCost ?? '')
}

export type VendorShortageGroup = {
  /** Null: no vendor can be proposed for these lines. */
  vendorId: string | null
  shortages: PartsShortage[]
}

const fits = (vendor: VendorChoice, shortage: ProposalLine) => carriesAllBrands(vendor.brandIds, shortage.catalogItemBrandId == null ? [] : [shortage.catalogItemBrandId])

type Proposals = { byLine: Map<string, string>; lineCounts: Map<string, number> }

const assignedCount = (proposals: Proposals, vendor: VendorChoice) => proposals.lineCounts.get(vendor.id) ?? 0

function assign(proposals: Proposals, shortages: ProposalLine[], vendor: VendorChoice) {
  for (const shortage of shortages) proposals.byLine.set(shortage.workshopTaskLineItemId, vendor.id)
  proposals.lineCounts.set(vendor.id, assignedCount(proposals, vendor) + shortages.length)
}

/** The first candidate that is offered here and carries the article brand: last ordered from (AUT-2782), then the server's. */
function knownVendor(shortage: ProposalLine, vendors: VendorChoice[]): VendorChoice | undefined {
  return [...shortage.vendorHistory.map((use) => use.vendorId), ...(shortage.suggestedVendorIds ?? [])].map((id) => vendors.find((vendor) => vendor.id === id && fits(vendor, shortage))).find(Boolean)
}

/** Greedy: the vendor that carries most of the remaining branded lines takes them, until no vendor fits any. */
function assignByBrand(proposals: Proposals, lines: ProposalLine[], vendors: VendorChoice[]) {
  let remaining = lines
  while (remaining.length > 0) {
    const covered = (vendor: VendorChoice) => remaining.filter((shortage) => fits(vendor, shortage)).length
    const best = [...vendors].sort((a, b) => covered(b) - covered(a) || assignedCount(proposals, b) - assignedCount(proposals, a))[0]
    if (!best || covered(best) === 0) return
    assign(proposals, remaining.filter((shortage) => fits(best, shortage)), best)
    remaining = remaining.filter((shortage) => !fits(best, shortage))
  }
}

/** A branded line left over (only unrestricted vendors fit) is proposed when exactly one vendor can supply it. */
function assignOnlyFit(proposals: Proposals, lines: ProposalLine[], vendors: VendorChoice[]) {
  for (const shortage of lines) {
    const fitting = vendors.filter((vendor) => fits(vendor, shortage))
    if (fitting.length === 1) assign(proposals, [shortage], fitting[0]!)
  }
}

/** A part without a brand joins the vendor with most lines; it is never given to one of several vendors at random. */
function assignUnbranded(proposals: Proposals, lines: ProposalLine[], vendors: VendorChoice[]) {
  const main = [...vendors].sort((a, b) => assignedCount(proposals, b) - assignedCount(proposals, a))[0]
  if (!main) return
  if (assignedCount(proposals, main) > 0 || vendors.length === 1) assign(proposals, lines, main)
}

/**
 * One vendor per orderable line (AUT-2781), so that as few orders as possible arise: the server's candidates first
 * (last ordered from, article listing), then the article brand.
 */
export function suggestVendors(shortages: ProposalLine[], vendors: VendorChoice[]): Map<string, string> {
  const active = [...vendors].sort((a, b) => a.name.localeCompare(b.name))
  const proposals: Proposals = { byLine: new Map(), lineCounts: new Map() }
  const open: ProposalLine[] = []
  for (const shortage of shortages.filter(isOrderable)) {
    const known = knownVendor(shortage, active)
    if (known) assign(proposals, [shortage], known)
    else open.push(shortage)
  }
  const branded = open.filter((shortage) => shortage.catalogItemBrandId != null)
  // By assigned brands only: a vendor without brands is never picked among several at random.
  assignByBrand(proposals, branded, active.filter((vendor) => vendor.brandIds.length > 0))
  assignOnlyFit(proposals, branded.filter((shortage) => !proposals.byLine.has(shortage.workshopTaskLineItemId)), active)
  assignUnbranded(proposals, open.filter((shortage) => shortage.catalogItemBrandId == null), active)
  return proposals.byLine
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
