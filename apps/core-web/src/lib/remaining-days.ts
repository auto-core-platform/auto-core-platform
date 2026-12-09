import { formatLocalDateInZone } from '@/lib/format'

const VIENNA_TIME_ZONE = 'Europe/Vienna'
const DAY_MS = 86_400_000

export type RemainingDaysTone = 'expired' | 'urgent' | 'soon' | 'ok'

/** The calendar day (`YYYY-MM-DD`) in Vienna at `now`; the UTC day is wrong for the first hour after midnight. */
export function viennaToday(now: Date = new Date()): string {
  return formatLocalDateInZone(now, VIENNA_TIME_ZONE)
}

function dayNumber(isoDay: string): number {
  const [year, month, day] = isoDay.slice(0, 10).split('-').map(Number)
  return Date.UTC(year, month - 1, day) / DAY_MS
}

/** Whole days from `today` to `endsOn` (both `YYYY-MM-DD`): 0 on the end day, negative once it has passed. */
export function daysUntil(endsOn: string, today: string): number {
  return dayNumber(endsOn) - dayNumber(today)
}

/** Red up to 7 days, yellow up to 30 days; a day before today is expired. */
export function remainingDaysTone(days: number): RemainingDaysTone {
  if (days < 0) return 'expired'
  if (days <= 7) return 'urgent'
  if (days <= 30) return 'soon'
  return 'ok'
}
