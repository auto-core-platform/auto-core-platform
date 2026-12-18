import type { MechanicTaskDetail } from '@/api/mechanic'
import { formatQuantityLocalized, formatTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

const MS_PER_MINUTE = 60_000

/** Vorgabezeit in hours: sum of LABOR line quantities. */
export function plannedLaborHours(lineItems: MechanicTaskDetail['lineItems']): number {
  return lineItems
    .filter((lineItem) => lineItem.type === 'LABOR')
    .reduce((sum, lineItem) => sum + lineItem.qty, 0)
}

/** Booked minutes at response time plus the time that passed since. */
export function liveLaborMinutes(
  totalAtFetch: number,
  running: boolean,
  fetchedAtMs: number,
  nowMs: number,
): number {
  if (!running) return totalAtFetch
  return totalAtFetch + Math.max(0, Math.floor((nowMs - fetchedAtMs) / MS_PER_MINUTE))
}

export function isLaborOverrun(actualMinutes: number, plannedHours: number): boolean {
  // Whole minutes: fractional hours (0.4 + 0.2) would delay the warning by a minute.
  return plannedHours > 0 && actualMinutes >= Math.round(plannedHours * 60)
}

/** Under 0.1 h (6 min) hours would round to "0,0", so show minutes instead. */
export function isLaborMinutesDisplay(minutes: number): boolean {
  return minutes > 0 && minutes < 6
}

export function formatLaborHours(hours: number, language: string = 'de'): string {
  return formatQuantityLocalized(hours, language, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

export function formatClockTime(iso: string): string {
  return formatTimeInZone(iso, DEFAULT_TIME_ZONE) ?? ''
}
