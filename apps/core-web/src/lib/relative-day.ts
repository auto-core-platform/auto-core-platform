import { addLocalDays, zonedWallClockToUtc } from '@/lib/format/timezone'
import { viennaToday } from '@/lib/remaining-days'

const SITE_TIME_ZONE = 'Europe/Vienna'

/**
 * Stored links carry `today` / `tomorrow` instead of a date, so a saved dashboard widget stays current. The day is the
 * site day (Europe/Vienna, `today` as `YYYY-MM-DD`), not the browser's, so the change of day follows the workshop clock.
 */
export function resolveRelativeDay(value: string, today: string = viennaToday()): string {
  const offset = value === 'today' ? 0 : value === 'tomorrow' ? 1 : -1
  if (offset < 0) return value
  const [year, month, day] = addLocalDays(today, offset).split('-').map(Number)
  return zonedWallClockToUtc(SITE_TIME_ZONE, year, month, day, 0, 0).toISOString()
}
