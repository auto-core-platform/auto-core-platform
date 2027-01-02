import type { MechanicTaskDetail } from '@/api/mechanic'
import { formatQuantityLocalized, formatTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

const MS_PER_MINUTE = 60_000

/** Vorgabezeit in hours of the LABOR lines; a fixed-price line's quantity is not its time (AUT-4352). */
export function plannedLaborHours(lineItems: MechanicTaskDetail['lineItems']): number {
  return lineItems
    .filter((lineItem) => lineItem.type === 'LABOR')
    .reduce((sum, lineItem) => sum + (lineItem.plannedHours ?? lineItem.qty), 0)
}

/** Booked minutes at response time plus the minutes the clock moved on since, like the server counts them (AUT-4961). */
export function liveLaborMinutes(
  totalAtFetch: number,
  running: boolean,
  fetchedAtMs: number,
  nowMs: number,
): number {
  if (!running) return totalAtFetch
  return totalAtFetch + Math.max(0, Math.floor(nowMs / MS_PER_MINUTE) - Math.floor(fetchedAtMs / MS_PER_MINUTE))
}

export function isLaborOverrun(actualMinutes: number, plannedHours: number): boolean {
  // Whole minutes: fractional hours (0.4 + 0.2) would delay the warning by a minute.
  return plannedHours > 0 && actualMinutes >= Math.round(plannedHours * 60)
}

/** Under 0.1 h (6 min) hours would round to "0,0", so show minutes instead. */
export function isLaborMinutesDisplay(minutes: number): boolean {
  return minutes > 0 && minutes < 6
}

export function laborTotalKey(inMinutes: boolean, hasPlan: boolean) {
  if (inMinutes) {
    return hasPlan
      ? ('mechanic.taskDetail.header.labor.totalMinOf' as const)
      : ('mechanic.taskDetail.header.labor.totalMin' as const)
  }
  return hasPlan
    ? ('mechanic.taskDetail.header.labor.totalOf' as const)
    : ('mechanic.taskDetail.header.labor.total' as const)
}

export function formatLaborHours(hours: number, language: string = 'de'): string {
  return formatQuantityLocalized(hours, language, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

export function formatClockTime(iso: string): string {
  return formatTimeInZone(iso, DEFAULT_TIME_ZONE) ?? ''
}

/** Booked time without unit: whole minutes below 0.1 h, else hours with one decimal. */
export function formatLaborActual(minutes: number, language: string = 'de'): string {
  return isLaborMinutesDisplay(minutes) ? String(minutes) : formatLaborHours(minutes / 60, language)
}
