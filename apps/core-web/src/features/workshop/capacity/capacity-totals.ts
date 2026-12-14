import { formatPercent } from '@/lib/format'
import { i18n } from '@/lib/i18n'
import { formatHours } from './capacity-format'

export type CapacityTotalsFigures = {
  availableHours: number
  bookedHours: number
  freeHours: number
  utilizationPercent: number | null
}

/** Utilization above this share is flagged as high. */
export const HIGH_UTILIZATION_PERCENT = 90

export type UtilizationLevel = 'normal' | 'high' | 'over'

export function utilizationLevel(percent: number | null): UtilizationLevel {
  if (percent === null) return 'normal'
  if (percent > 100) return 'over'
  return percent > HIGH_UTILIZATION_PERCENT ? 'high' : 'normal'
}

/** A day booked above nothing (no mechanic works) has no percent but is over. */
export function dayUtilizationLevel(day: { utilizationPercent: number | null; isOverbooked: boolean }): UtilizationLevel {
  if (day.utilizationPercent === null && day.isOverbooked) return 'over'
  return utilizationLevel(day.utilizationPercent)
}

/** Keeps the number and its percent sign on one line. */
function percentText(percent: number | null): string {
  return formatPercent(percent).replace(/\s+(?=%)/, '\u00a0')
}

export function formatTotalBooked(figures: CapacityTotalsFigures): string {
  return i18n.t('capacity.weekGrid.totalBooked', {
    ns: 'workshop',
    booked: formatHours(figures.bookedHours),
    available: formatHours(figures.availableHours),
  })
}

export function formatTotalFree(figures: CapacityTotalsFigures): string {
  return i18n.t('capacity.weekGrid.totalFree', {
    ns: 'workshop',
    hours: formatHours(figures.freeHours),
    percent: percentText(figures.utilizationPercent),
  })
}

export function formatWeekTotal(figures: CapacityTotalsFigures): string {
  return i18n.t('capacity.page.weekTotalValue', {
    ns: 'workshop',
    booked: formatHours(figures.bookedHours),
    available: formatHours(figures.availableHours),
    free: formatHours(figures.freeHours),
    percent: percentText(figures.utilizationPercent),
  })
}
