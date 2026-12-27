import { formatLocalDateInZone } from '@/lib/format/timezone'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

/**
 * AUT-3267/AUT-3328: one plausibility range for typed document dates (the API applies the same limits).
 * All days are `yyyy-MM-dd`; today is the day of the sites (AT and DE share it).
 */
export const siteToday = () => formatLocalDateInZone(new Date(), DEFAULT_TIME_ZONE)

/** Only for comparing `yyyy-MM-dd` text, so a 29 February needs no special case. */
export function shiftYears(day: string, years: number): string {
  return `${Number(day.slice(0, 4)) + years}${day.slice(4)}`
}

/** More than 5 years back or 1 year ahead is a typo (2126, 1926, 0026). */
export function isDayOutOfRange(day: string, today: string = siteToday()): boolean {
  return day < shiftYears(today, -5) || day > shiftYears(today, 1)
}
