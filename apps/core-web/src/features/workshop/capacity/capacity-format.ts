import { formatHours as formatHoursValue, formatTimeInZone } from '@/lib/format'
import { i18n } from '@/lib/i18n'

export type CapacityCellHours = {
  capacityHours: number
  bookedHours: number
  freeHours: number
  isOverbooked: boolean
  overloadHours: number
}

/** AUT-3827: completed and invoiced orders stay booked, shown muted as done. */
export function isFinishedCapacityOrder(order: { status: string }): boolean {
  return order.status === 'COMPLETED' || order.status === 'INVOICED'
}

/** Hours still to work: finished orders are booked but no longer open. */
export function openOrderHours(orders: { status: string; plannedLaborHours: number }[]): number {
  const sum = orders
    .filter((order) => !isFinishedCapacityOrder(order))
    .reduce((total, order) => total + order.plannedLaborHours, 0)
  return Math.round(sum * 100) / 100
}

export function formatHours(value: number): string {
  return formatHoursValue(value)
}

export function describeCellHours(cell: CapacityCellHours, orderCount = 0): string {
  if (cell.capacityHours === 0 && orderCount === 0) {
    return i18n.t('capacity.cell.closed', { ns: 'workshop' })
  }
  if (cell.capacityHours === 0) {
    return i18n.t(
      orderCount === 1 ? 'capacity.cell.closedWithOrdersOne' : 'capacity.cell.closedWithOrdersMany',
      { ns: 'workshop', count: orderCount },
    )
  }
  if (cell.isOverbooked) {
    return i18n.t('capacity.cell.overbooked', { ns: 'workshop', hours: formatHours(cell.overloadHours) })
  }
  if (cell.freeHours === 0) {
    // AUT-3837: hours not booked but no longer free have passed today.
    const key = cell.bookedHours < cell.capacityHours ? 'capacity.cell.noneLeft' : 'capacity.cell.fullyBooked'
    return i18n.t(key, { ns: 'workshop' })
  }
  return i18n.t('capacity.cell.free', { ns: 'workshop', hours: formatHours(cell.freeHours) })
}

export function formatChipTime(isoInstant: string | null | undefined, timeZone: string): string | null {
  return formatTimeInZone(isoInstant, timeZone)
}
