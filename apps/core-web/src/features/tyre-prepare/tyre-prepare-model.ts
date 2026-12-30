import type { TyrePrepareItem } from '@/api/tyre-prepare'
import { localeCompareDisplay } from '@/lib/format'

export type PrepareSort = 'bin' | 'time'

export function prepareRowKey(item: Pick<TyrePrepareItem, 'workshopOrderId' | 'tyreSetId'>): string {
  return `${item.workshopOrderId}:${item.tyreSetId}`
}

export function shelfReturnKey(entry: { tyreSetId: string }): string {
  return `return:${entry.tyreSetId}`
}

/** "Regal · Fach", or the placeholder when the set has no bin. */
export function formatPrepareBin(item: Pick<TyrePrepareItem, 'locationCode' | 'binLabel'>, emDash: string): string {
  return [item.locationCode, item.binLabel].filter(Boolean).join(' · ') || emDash
}

/** Natural order: "R2" before "R10". */
function compareNatural(a: string, b: string): number {
  const left = a.match(/\d+|\D+/g) ?? []
  const right = b.match(/\d+|\D+/g) ?? []
  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const [x, y] = [left[index], right[index]]
    const bothNumbers = /^\d/.test(x) && /^\d/.test(y)
    const order = bothNumbers ? Number(x) - Number(y) : localeCompareDisplay(x, y)
    if (order !== 0) return order
  }
  return left.length - right.length
}

function compareBin(a: TyrePrepareItem, b: TyrePrepareItem): number {
  const left = formatPrepareBin(a, '')
  const right = formatPrepareBin(b, '')
  // Sets without a bin go last: the walk through the store ends with them.
  if (!left !== !right) return left ? -1 : 1
  return compareNatural(left, right)
}

export function sortPrepareItems(items: readonly TyrePrepareItem[], sort: PrepareSort): TyrePrepareItem[] {
  return [...items].sort((a, b) => {
    const byTime = a.scheduledStartAt.localeCompare(b.scheduledStartAt)
    const primary = sort === 'bin' ? compareBin(a, b) : byTime
    return primary || byTime || a.orderNumber.localeCompare(b.orderNumber)
  })
}

/** Rows somebody has to fetch; `maybe` rows are stored wheels of a visit without a tyre reason (AUT-4163). */
export function neededPrepareItems(items: readonly TyrePrepareItem[]): TyrePrepareItem[] {
  return items.filter((item) => !item.maybe)
}

export function countOpen(items: readonly TyrePrepareItem[]): number {
  return items.filter((item) => !item.prepared).length
}

/** Open rows with an urgent tyre condition. */
export function countUrgentOpen(items: readonly TyrePrepareItem[]): number {
  return items.filter((item) => !item.prepared && item.worstStatus === 'URGENT').length
}
