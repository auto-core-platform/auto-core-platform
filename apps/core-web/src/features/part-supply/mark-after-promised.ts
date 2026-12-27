import type { PartSupplyLine } from '@/api/part-supply'
import { formatLocalDateInZone } from '@/lib/format/timezone'
import type { SupplyLine } from './part-supply-context'

/**
 * Marked here and not by the API, so the mark follows the promised pickup the page shows, however it was changed.
 * Days are compared in the site time zone.
 */
export function markAfterPromised(line: PartSupplyLine, promisedAt: string | null): SupplyLine {
  const promisedDay = promisedAt ? formatLocalDateInZone(new Date(promisedAt), 'Europe/Vienna') : null
  const late = (expected: string | null) => promisedDay !== null && expected !== null && expected > promisedDay
  return { ...line, orders: line.orders.map((order) => ({ ...order, afterPromised: late(order.expectedDate) })) }
}
