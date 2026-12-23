import { zonedWallClockToUtc } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

export type LoanerWhoHadIssue = 'missing' | 'future'

/**
 * ISO instant of the date (`yyyy-MM-dd`) and time (`HH:mm`), read in the time zone the app shows times in,
 * whatever the browser's own zone is; null while one is missing or unreadable.
 */
export function whoHadInstant(date: string, time: string): string | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const clock = /^(\d{2}):(\d{2})$/.exec(time)
  if (!day || !clock) return null
  const [year, month, dayOfMonth, hour, minute] = [...day.slice(1), ...clock.slice(1)].map(Number)
  return zonedWallClockToUtc(DEFAULT_TIME_ZONE, year, month, dayOfMonth, hour, minute).toISOString()
}

/** Why a search cannot run: a field is missing, or the time has not happened yet (nothing to answer). */
export function whoHadIssue(vehicleId: string, at: string | null, now: number = Date.now()): LoanerWhoHadIssue | null {
  if (!vehicleId || !at) return 'missing'
  return new Date(at).getTime() > now ? 'future' : null
}
