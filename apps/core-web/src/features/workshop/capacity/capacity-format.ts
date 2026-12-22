import { formatHours as formatHoursValue, formatTimeInZone } from '@/lib/format'
import { i18n } from '@/lib/i18n'

export type CapacityCellHours = {
  capacityHours: number
  bookedHours: number
  freeHours: number
  isOverbooked: boolean
  overloadHours: number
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
    return i18n.t('capacity.cell.fullyBooked', { ns: 'workshop' })
  }
  return i18n.t('capacity.cell.free', { ns: 'workshop', hours: formatHours(cell.freeHours) })
}

export function formatChipTime(isoInstant: string | null | undefined, timeZone: string): string | null {
  return formatTimeInZone(isoInstant, timeZone)
}
