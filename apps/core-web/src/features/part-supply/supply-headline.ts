import type { PartSupplyLine, PartSupplyOrder } from '@/api/part-supply'

interface HeadlineTask {
  status: string
  lineItems?: ReadonlyArray<{ id: string; type?: string | null; partExecutionStatus?: string | null }> | null
}

export interface SupplyHeadline {
  /** Day the last ordered part is expected; null while that is not known. */
  date: string | null
  warning: 'afterPromised' | 'overdue' | null
}

const OPEN_PART_STATUSES = ['REQUESTED', 'PENDING_PICK']

function warningOf(orders: ReadonlyArray<PartSupplyOrder>): SupplyHeadline['warning'] {
  if (orders.some((order) => order.afterPromised)) return 'afterPromised'
  return orders.some((order) => order.overdue) ? 'overdue' : null
}

/** A requested part without an order, or an order without a day, leaves the arrival open. */
function lastDay(orders: ReadonlyArray<PartSupplyOrder>, requestedWithoutOrder: boolean): string | null {
  const days = orders.map((order) => order.expectedDate)
  if (requestedWithoutOrder || days.includes(null)) return null
  return (days as string[]).sort().at(-1) ?? null
}

/** What the "Wartet auf n Teile" line adds, over the same open part lines it counts. */
export function supplyHeadline(
  tasks: ReadonlyArray<HeadlineTask>,
  lines: ReadonlyMap<string, PartSupplyLine>,
): SupplyHeadline | null {
  const open = tasks
    .filter((task) => task.status !== 'DONE')
    .flatMap((task) => task.lineItems ?? [])
    .filter((line) => line.type === 'PART' && OPEN_PART_STATUSES.includes(line.partExecutionStatus ?? ''))
  const orders = open.flatMap((line) => lines.get(line.id)?.orders ?? [])
  if (orders.length === 0) return null
  const requestedWithoutOrder = open.some(
    (line) => line.partExecutionStatus === 'REQUESTED' && !lines.get(line.id)?.orders.length,
  )
  return { date: lastDay(orders, requestedWithoutOrder), warning: warningOf(orders) }
}
