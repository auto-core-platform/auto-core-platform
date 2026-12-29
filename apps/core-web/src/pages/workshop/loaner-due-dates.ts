import type { components } from '@/api/generated/openapi'
import { addLocalDays, formatLocalDateInZone } from '@/lib/format/timezone'

export type LoanerPickerl = components['schemas']['LoanerPickerlDto']

/** How early the fleet list reminds of an ending insurance. */
const INSURANCE_REMINDER_DAYS = 30

/** Workshop calendar day (YYYY-MM-DD); null for an unreadable input. */
export function loanerDay(value: Date | string): string | null {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : formatLocalDateInZone(date, 'Europe/Vienna')
}

export function formatStickerMonth(month: string): string {
  return month.split('-').reverse().join('/')
}

/** `due` in the sticker month, `expired` after it, `blocked` after the tolerance period. */
export function pickerlState(pickerl: LoanerPickerl | null | undefined, day: string | null): 'due' | 'expired' | 'blocked' | null {
  if (!pickerl || !day) return null
  if (day > pickerl.latestValidUntil) return 'blocked'
  const month = day.slice(0, 7)
  if (month > pickerl.dueMonth) return 'expired'
  return month === pickerl.dueMonth ? 'due' : null
}

export function insuranceState(validUntil: string | null | undefined, day: string | null): 'soon' | 'expired' | null {
  if (!validUntil || !day) return null
  if (day > validUntil) return 'expired'
  return validUntil <= addLocalDays(day, INSURANCE_REMINDER_DAYS) ? 'soon' : null
}

/** What a booking has to warn about: the sticker is, or gets, expired during the loan. */
export function loanPickerlWarning(pickerl: LoanerPickerl | null | undefined, from: string, to: string) {
  const fromDay = loanerDay(from)
  const toDay = loanerDay(to)
  if (!pickerl || !fromDay || !toDay || toDay.slice(0, 7) <= pickerl.dueMonth) return null
  return {
    expiredAtStart: fromDay.slice(0, 7) > pickerl.dueMonth,
    /** `closed`: no hand-over at the planned start; `ends`: only until the last tolerated day. */
    handOver: fromDay > pickerl.latestValidUntil ? ('closed' as const) : toDay > pickerl.latestValidUntil ? ('ends' as const) : null,
  }
}
