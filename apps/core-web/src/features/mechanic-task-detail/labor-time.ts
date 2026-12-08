import type { MechanicTaskDetail } from '@/api/mechanic'
import { formatNumber, formatTimeInZone, resolvedSystemTimeZone } from '@/lib/format'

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
  return plannedHours > 0 && actualMinutes >= plannedHours * 60
}

export function formatLaborHours(hours: number): string {
  return formatNumber(hours, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

export function formatClockTime(iso: string): string {
  return formatTimeInZone(iso, resolvedSystemTimeZone()) ?? ''
}
