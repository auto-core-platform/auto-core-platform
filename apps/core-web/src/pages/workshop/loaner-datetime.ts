/** `datetime-local` value (local time) of an ISO string, or of now when none is given. */
export function toLocalDateTimeInput(iso?: string) {
  if (!iso) {
    const now = new Date()
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset())
    return now.toISOString().slice(0, 16)
  }
  const date = new Date(iso)
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset())
  return date.toISOString().slice(0, 16)
}

const QUARTER_MS = 15 * 60_000
const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS
const CLOSING_HOUR = 18

/** Longest booking that is created without confirmation. */
export const LONG_BOOKING_DAYS = 14
/** A start further in the past than this needs confirmation. */
const PAST_START_GRACE_MS = HOUR_MS

export type LoanerPeriod = { from: string; to: string }
export type LoanerPeriodIssue = 'endInPast' | 'startInPast' | 'tooLong'
export type LoanerQuickRange = 'oneDay' | 'twoDays' | 'untilOrder'

function roundToQuarter(date: Date, mode: 'up' | 'nearest') {
  const fn = mode === 'up' ? Math.ceil : Math.round
  return new Date(fn(date.getTime() / QUARTER_MS) * QUARTER_MS)
}

function period(from: Date, to: Date): LoanerPeriod {
  return { from: toLocalDateTimeInput(from.toISOString()), to: toLocalDateTimeInput(to.toISOString()) }
}

/** Today from the next quarter hour until closing time (next day when closing is less than 1 h away). */
export function defaultLoanerPeriod(now: Date = new Date()): LoanerPeriod {
  const from = roundToQuarter(now, 'up')
  const to = new Date(from)
  to.setHours(CLOSING_HOUR, 0, 0, 0)
  if (to.getTime() - from.getTime() < HOUR_MS) to.setDate(to.getDate() + 1)
  return period(from, to)
}

/** Appointment start to scheduled end of the order, rounded to 15 min; the default period when the order has no usable times. */
export function loanerPeriodFromOrder(
  order: { scheduled_start_at?: string | null; scheduled_end_at?: string | null } | undefined,
  now: Date = new Date(),
): LoanerPeriod {
  const start = order?.scheduled_start_at ? new Date(order.scheduled_start_at) : null
  const end = order?.scheduled_end_at ? new Date(order.scheduled_end_at) : null
  if (!start || !end || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return defaultLoanerPeriod(now)
  }
  const from = roundToQuarter(start, 'nearest')
  const to = roundToQuarter(end, 'up')
  return to > from ? period(from, to) : defaultLoanerPeriod(now)
}

/** Quick range from the given start; `untilOrder` needs the order end and returns null without it. */
export function quickLoanerPeriod(
  kind: LoanerQuickRange,
  fromInput: string,
  orderEnd?: string | null,
): LoanerPeriod | null {
  const from = new Date(fromInput)
  if (Number.isNaN(from.getTime())) return null
  if (kind === 'untilOrder') {
    if (!orderEnd) return null
    const to = roundToQuarter(new Date(orderEnd), 'up')
    return to > from ? period(from, to) : null
  }
  return period(from, new Date(from.getTime() + (kind === 'oneDay' ? 1 : 2) * DAY_MS))
}

/** First plausibility problem of a booking period, or null. `endInPast` is rejected, the others need confirmation. */
export function assessLoanerPeriod(fromInput: string, toInput: string, now: Date = new Date()): LoanerPeriodIssue | null {
  const from = new Date(fromInput)
  const to = new Date(toInput)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null
  if (to < now) return 'endInPast'
  if (isLongLoanerPeriod(fromInput, toInput)) return 'tooLong'
  if (now.getTime() - from.getTime() > PAST_START_GRACE_MS) return 'startInPast'
  return null
}

const durationMs = (from: string, to: string) => new Date(to).getTime() - new Date(from).getTime()

/** A loan the API only accepts with a confirmation (`LOANER_LONG_PERIOD_DAYS`). */
export function isLongLoanerPeriod(from: string, to: string): boolean {
  return durationMs(from, to) > LONG_BOOKING_DAYS * DAY_MS
}

/** As the API does for a saved booking: only a loan that gets longer asks again. */
export function needsLongPeriodConfirm(next: LoanerPeriod, previous: LoanerPeriod): boolean {
  return isLongLoanerPeriod(next.from, next.to) && durationMs(next.from, next.to) > durationMs(previous.from, previous.to)
}

/** Why a new return date of a booking cannot be saved, as a translation key. */
export function returnDateProblem(next: string, plannedFrom: string, now: number) {
  const time = new Date(next).getTime()
  if (Number.isNaN(time) || time <= new Date(plannedFrom).getTime()) return 'loaner.extendDialog.invalidDate' as const
  return time <= now ? ('loaner.period.endInPast' as const) : null
}

/** "+1 day" counts from the booked end, or from now once that has passed. */
export function oneDayAfter(plannedTo: string, now: number): Date {
  return new Date(Math.max(new Date(plannedTo).getTime(), now) + DAY_MS)
}

/** Whether `next` is an earlier minute than `saved`. */
export function isEarlierReturn(next: string, saved: string): boolean {
  const minute = (value: string) => Math.floor(new Date(value).getTime() / 60_000)
  return minute(next) < minute(saved)
}

/** New end offered at a late hand-over: the booked duration from now, as a `datetime-local` value. */
export function proposedHandOverEnd(plannedFrom: string, plannedTo: string, now: number): string {
  const end = new Date(now + durationMs(plannedFrom, plannedTo))
  return toLocalDateTimeInput(roundToQuarter(end, 'up').toISOString())
}
