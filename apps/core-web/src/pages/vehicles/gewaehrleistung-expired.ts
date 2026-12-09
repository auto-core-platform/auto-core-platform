import { formatLocalDateInZone } from '@/lib/format'

const DAY_MS = 86_400_000

/** Whole days a Basisfrist (`YYYY-MM-DD`) ended before the Europe/Vienna day of `now`; 0 while it still runs. */
export function daysExpiredSince(endsOn: string, now: Date = new Date()): number {
  const today = Date.parse(`${formatLocalDateInZone(now, 'Europe/Vienna')}T00:00:00Z`)
  const ended = Date.parse(`${endsOn.slice(0, 10)}T00:00:00Z`)
  return Math.max(0, Math.round((today - ended) / DAY_MS))
}
