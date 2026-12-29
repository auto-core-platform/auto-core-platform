import type { SupplyLine, SupplyOrder } from './part-supply-context'

export interface SupplyHeadline {
  /** Day the last missing part is expected; null while that is not known. */
  date: string | null
  warning: 'afterPromised' | 'overdue' | null
}

function warningOf(orders: ReadonlyArray<SupplyOrder>): SupplyHeadline['warning'] {
  if (orders.some((order) => order.afterPromised)) return 'afterPromised'
  return orders.some((order) => order.overdue) ? 'overdue' : null
}

/** A missing part without an order, or an order without a day, leaves the arrival open. */
function lastDay(orders: ReadonlyArray<SupplyOrder>, withoutOrder: boolean): string | null {
  const days = orders.map((order) => order.expectedDate)
  if (withoutOrder || days.includes(null)) return null
  return (days as string[]).sort().at(-1) ?? null
}

/** What the "Wartet auf n Teile" line adds, over the same missing part lines it counts. */
export function supplyHeadline(
  missingLineIds: ReadonlySet<string>,
  lines: ReadonlyMap<string, SupplyLine>,
): SupplyHeadline | null {
  const missing = [...missingLineIds]
  const orders = missing.flatMap((id) => lines.get(id)?.orders ?? [])
  if (orders.length === 0) return null
  const withoutOrder = missing.some((id) => !lines.get(id)?.orders.length)
  return { date: lastDay(orders, withoutOrder), warning: warningOf(orders) }
}
