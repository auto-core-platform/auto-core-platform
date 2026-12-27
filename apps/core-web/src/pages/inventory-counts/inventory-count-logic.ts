import { can, type Access } from '@/access/access'
import { daysUntil } from '@/lib/remaining-days'
import type { InventoryCount, InventoryCountLine, InventoryCountStatus } from '@/api/inventory-counts'

/** Entering counts is open to `stock.count` holders while the count is open or counting. */
export function canEnterCounts(status: InventoryCountStatus, access: Access | null | undefined): boolean {
  return can(access, 'stock.count') && (status === 'OPEN' || status === 'COUNTING')
}

/**
 * Difference the server books (or booked): counted minus on-hand at the count. Before completion the server has no
 * figure yet, so the difference to the quantity at opening stands in; null while not counted or while that is hidden (blind count).
 */
export function lineDifference(
  line: Pick<InventoryCountLine, 'countedQty' | 'expectedQtySnapshot' | 'bookingDifference'> & Partial<Pick<InventoryCountLine, 'alreadyBookedByCountNumber' | 'recountRequested'>>,
): number | null {
  // Left out of posting and sent to a recount: the server has no booked figure, so none is made up.
  if (line.recountRequested && line.bookingDifference == null) return null
  // Another count already booked this bin: nothing would be booked for the line until it is counted again.
  if (line.alreadyBookedByCountNumber) return null
  if (line.bookingDifference != null) return Number(line.bookingDifference)
  if (line.countedQty == null || line.expectedQtySnapshot == null) return null
  return Number(line.countedQty) - Number(line.expectedQtySnapshot)
}

/** Value of the difference at the unit value the server books it at (average or last EK); null without a difference or a valuation basis. */
export function lineDifferenceValue(
  line: Pick<InventoryCountLine, 'countedQty' | 'expectedQtySnapshot' | 'bookingDifference' | 'unitCost'> & Partial<Pick<InventoryCountLine, 'alreadyBookedByCountNumber' | 'recountRequested'>>,
): number | null {
  const difference = lineDifference(line)
  return difference == null || line.unitCost == null ? null : difference * Number(line.unitCost)
}

/** The server values differences once the count is completed (preview) or posted (booked); before that a missing value means nothing. */
export function valuationApplies(status: InventoryCountStatus): boolean {
  return status === 'COMPLETED' || status === 'POSTED'
}

/** Lines with a difference the server cannot value; posting them is refused. */
export function unvaluedDifferingLines(lines: readonly InventoryCountLine[]): InventoryCountLine[] {
  return lines.filter((line) => (lineDifference(line) ?? 0) !== 0 && line.unitCost == null)
}

export type DifferenceTotals = { surplusValue: number; shortageValue: number; balance: number; differenceCount: number; uncounted: number }

/** Surplus and shortage kept apart (value at the server's unit cost) plus balance, lines with a difference and uncounted lines. */
export function differenceTotals(lines: readonly InventoryCountLine[]): DifferenceTotals {
  const totals: DifferenceTotals = { surplusValue: 0, shortageValue: 0, balance: 0, differenceCount: 0, uncounted: uncountedLineCount(lines) }
  for (const line of lines) {
    if ((lineDifference(line) ?? 0) === 0) continue
    totals.differenceCount += 1
    const value = lineDifferenceValue(line) ?? 0
    if (value > 0) totals.surplusValue += value
    else totals.shortageValue += value
  }
  totals.balance = totals.surplusValue + totals.shortageValue
  return totals
}

export type LineSort = 'default' | 'value'

/** `value` puts the largest absolute difference value first (unvalued differences after, by quantity); `default` keeps the server order. */
export function sortLines(lines: readonly InventoryCountLine[], sort: LineSort): InventoryCountLine[] {
  if (sort === 'default') return [...lines]
  const weight = (line: InventoryCountLine) => Math.abs(lineDifferenceValue(line) ?? 0)
  return [...lines].sort((a, b) => weight(b) - weight(a) || Math.abs(lineDifference(b) ?? 0) - Math.abs(lineDifference(a) ?? 0))
}

/** Stock moved between opening and counting: on-hand at the count minus the quantity at opening; null when unknown or unchanged. */
export function movedSinceOpen(line: Pick<InventoryCountLine, 'onHandAtCount' | 'expectedQtySnapshot'>): number | null {
  if (line.onHandAtCount == null || line.expectedQtySnapshot == null) return null
  const moved = Number(line.onHandAtCount) - Number(line.expectedQtySnapshot)
  return moved === 0 ? null : moved
}

/** Lines nobody has entered a quantity for; completing counts them as 0 only on the user's decision. */
export function uncountedLineCount(lines: readonly Pick<InventoryCountLine, 'countedQty'>[]): number {
  return lines.filter((line) => line.countedQty == null).length
}

/** Uncounted lines in staging totes with staged parts: "Count as 0" skips them so staged workshop parts are never zeroed. */
export function uncountedStagedLines<T extends Pick<InventoryCountLine, 'countedQty' | 'hasStagedParts'>>(lines: readonly T[]): T[] {
  return lines.filter((line) => line.countedQty == null && line.hasStagedParts)
}

export type CounterProgress = {
  key: string
  name: string | null
  lineCount: number
  entryCount: number
  finished: boolean
  /** Only a counter with a user can report finished; scanner installations without one never can. */
  userId: string | null
}

/** One row per counter (user, or scanner installation without a user): lines touched, entries written, session finished. */
export function counterProgress(count: Pick<InventoryCount, 'lines' | 'finishedCounterIds'>): CounterProgress[] {
  const byKey = new Map<string, { name: string | null; lines: Set<string>; entries: number; userId: string | null }>()
  for (const line of count.lines) {
    for (const entry of line.entries) {
      const key = entry.countedByUserId ?? entry.installationId ?? 'unknown'
      const row = byKey.get(key) ?? {
        name: entry.countedByUserName ?? null,
        lines: new Set<string>(),
        entries: 0,
        userId: entry.countedByUserId ?? null,
      }
      row.lines.add(line.id)
      row.entries += 1
      byKey.set(key, row)
    }
  }
  return [...byKey.entries()].map(([key, row]) => ({
    key,
    name: row.name,
    lineCount: row.lines.size,
    entryCount: row.entries,
    finished: row.userId !== null && count.finishedCounterIds.includes(row.userId),
    userId: row.userId,
  }))
}

/** Counters who wrote entries, have a user to report with, and have not reported finished yet. */
export function unfinishedCounters(count: Pick<InventoryCount, 'lines' | 'finishedCounterIds'>): CounterProgress[] {
  return counterProgress(count).filter((counter) => counter.userId !== null && !counter.finished)
}

/** Lines still without a quantity in the list the user currently looks at (filter only, the search box is not part of it). */
export function uncountedInView(lines: readonly InventoryCountLine[], filter: LineFilter): number {
  return uncountedLineCount(filterLines(lines, '', filter))
}

/** Blocked lines of a refused posting: the server names them as `SKU @ BIN; SKU @ BIN`. */
export function parseBlockedLines(value: unknown): string[] {
  return typeof value === 'string' ? value.split('; ').filter(Boolean) : []
}

export const LINES_PAGE_SIZE = 50

export type LineFilter = 'all' | 'differences' | 'uncounted' | 'recount' | 'implausible'

/** ASCII letters and digits only, lower-case (mirrors core-api normalizeIdentifier and the sku_search column): "AF 1006" and "af-1006" match SKU "AF-1006" (AUT-1447). */
function normalizeIdentifier(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** Shorter inputs are too ambiguous for an exact EAN/OEM match (mirrors catalogCodeWhere). */
const MIN_CODE_LENGTH = 4

function matchesCatalogCode(line: Pick<InventoryCountLine, 'ean' | 'oemNormalized'>, rawSearch: string): boolean {
  const ean = rawSearch.trim()
  const oem = normalizeIdentifier(ean).toUpperCase()
  if (ean.length < MIN_CODE_LENGTH || oem.length < MIN_CODE_LENGTH) return false
  if (line.ean != null && line.ean === ean) return true
  return (line.oemNormalized ?? []).includes(oem)
}

function matchesSearch(line: InventoryCountLine, needle: string, skuNeedle: string, rawSearch: string): boolean {
  if (!needle) return true
  if ([line.sku, line.itemName, line.locationCode].some((value) => value.toLowerCase().includes(needle))) return true
  if (skuNeedle && normalizeIdentifier(line.sku).includes(skuNeedle)) return true
  return matchesCatalogCode(line, rawSearch)
}

/** Lines matching the search (SKU, item name, bin, exact EAN, normalized OEM) and the filter; differences need an expected quantity, so a blind count has none. */
export function filterLines(lines: readonly InventoryCountLine[], search: string, filter: LineFilter): InventoryCountLine[] {
  const needle = search.trim().toLowerCase()
  const skuNeedle = normalizeIdentifier(needle)
  return lines.filter((line) => {
    if (!matchesSearch(line, needle, skuNeedle, search)) return false
    if (filter === 'recount') return line.recountRequested
    if (filter === 'implausible') return line.implausible
    if (filter === 'uncounted') return line.countedQty == null
    if (filter === 'differences') return (lineDifference(line) ?? 0) !== 0
    return true
  })
}

/** Counters see only the requested lines once a reviewer sent some back for a recount. */
export function defaultLineFilter(count: Pick<InventoryCount, 'status' | 'lines'>): LineFilter {
  return count.status === 'COUNTING' && count.lines.some((line) => line.recountRequested) ? 'recount' : 'all'
}

export function pageOfLines<T>(lines: readonly T[], page: number): { rows: T[]; pageCount: number; page: number } {
  const pageCount = Math.max(1, Math.ceil(lines.length / LINES_PAGE_SIZE))
  const current = Math.min(Math.max(page, 0), pageCount - 1)
  return { rows: lines.slice(current * LINES_PAGE_SIZE, (current + 1) * LINES_PAGE_SIZE), pageCount, page: current }
}

/** Items of an item-list count with no line (no stock in a bin at opening): they need a bin picked by hand. */
export function itemListItemsWithoutLines(count: Pick<InventoryCount, 'scope' | 'status' | 'itemIds' | 'lines'>): string[] {
  if (count.scope !== 'ITEM_LIST' || (count.status !== 'OPEN' && count.status !== 'COUNTING')) return []
  const covered = new Set(count.lines.map((line) => line.catalogItemId))
  return count.itemIds.filter((id) => !covered.has(id))
}

/** Bins a count line can sit on: the server only keeps stock in bins and staging totes. */
export const COUNTABLE_LOCATION_TYPES: readonly string[] = ['bin', 'staging_tote']

/** Which empty-lines message applies: before opening, a running count the user can add to (explains why it is empty), or plain empty. */
export function emptyLinesKey(status: InventoryCountStatus, canAdd: boolean): 'draft' | 'open' | 'plain' {
  if (status === 'DRAFT') return 'draft'
  return canAdd ? 'open' : 'plain'
}

/** Splits lines (already in walking order) into consecutive runs of one bin, for the grouped count sheet. */
export function groupLinesByLocation(lines: readonly InventoryCountLine[]): { locationCode: string; lines: InventoryCountLine[] }[] {
  const groups: { locationCode: string; lines: InventoryCountLine[] }[] = []
  for (const line of lines) {
    const last = groups[groups.length - 1]
    if (last && last.locationCode === line.locationCode) last.lines.push(line)
    else groups.push({ locationCode: line.locationCode, lines: [line] })
  }
  return groups
}

/** Whole days an unposted count's Stichtag lies in the past (`today` = `YYYY-MM-DD`); null when posted, cancelled or not yet due. */
export function overdueDays(count: Pick<InventoryCount, 'status' | 'effectiveDate'>, today: string): number | null {
  if (count.status === 'POSTED' || count.status === 'CANCELLED') return null
  const days = -daysUntil(count.effectiveDate, today)
  return days > 0 ? days : null
}

/** At most this many item-list items without a line are named in the note; the rest is only counted. */
export const MAX_LISTED_UNCOVERED_ITEMS = 10

/** The first `max` ids to show and how many more there are. */
export function capListedItems(ids: readonly string[], max: number = MAX_LISTED_UNCOVERED_ITEMS): { shown: string[]; more: number } {
  return { shown: ids.slice(0, max), more: Math.max(0, ids.length - max) }
}

/** AUT-2368: true when the latest entry of the line was assumed as 0 when completing the count (nobody counted it). */
export function isAssumedZero(line: Pick<InventoryCountLine, 'entries'>): boolean {
  return line.entries.at(-1)?.assumedZero === true
}
