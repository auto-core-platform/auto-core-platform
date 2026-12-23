import { addDays, endOfMonth, format, parseISO, subDays, subMonths } from 'date-fns'

const ISO = 'yyyy-MM-dd'
const DISPLAY = 'dd.MM.yyyy'

/** Latest allowed lock date: yesterday. A lock date today or later is rejected by the API. */
export function latestLockDate(now: Date = new Date()): string {
  return format(subDays(now, 1), ISO)
}

/** Quick pick: last day of the previous month. */
export function previousMonthEnd(now: Date = new Date()): string {
  return format(endOfMonth(subMonths(now, 1)), ISO)
}

/** `yyyy-MM-dd` → `dd.MM.yyyy` for dialog text. */
export function formatLockDate(iso: string): string {
  const [year, month, day] = iso.split('-')
  return iso ? format(new Date(Number(year), Number(month) - 1, Number(day)), DISPLAY) : ''
}

/** True when the entered lock date is today or later. */
export function isLockDateNotPast(lockDate: string, now: Date = new Date()): boolean {
  return lockDate !== '' && lockDate > latestLockDate(now)
}

/** The days a new lock date locks in addition: after the stored one (all earlier days without one). */
export function newlyLockedRange(storedLockDate: string, newLockDate: string) {
  const dateFrom = storedLockDate ? format(addDays(parseISO(storedLockDate), 1), ISO) : null
  return { dateFrom, dateTo: newLockDate }
}
