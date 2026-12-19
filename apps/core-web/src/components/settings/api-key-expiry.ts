import { todayInputValue } from '@/lib/date-utils'

export type ExpiryChoice = '3' | '6' | '12' | 'custom'

export const EXPIRY_CHOICES: readonly ExpiryChoice[] = ['3', '6', '12', 'custom']
export const DEFAULT_EXPIRY_CHOICE: ExpiryChoice = '12'
export const GRACE_PERIOD_DAYS = [7, 14, 30] as const
export const DEFAULT_GRACE_PERIOD_DAYS = 7
/** Keys that expire within this many days are flagged; within the second window they are urgent. */
export const EXPIRY_WARNING_DAYS = 30
export const EXPIRY_URGENT_DAYS = 7

const DAY_MS = 24 * 60 * 60 * 1000
/** Longest key lifetime the API accepts by default (`API_KEY_MAX_LIFETIME_DAYS`); no longer expiry is offered. */
export const API_KEY_MAX_LIFETIME_DAYS = 365

/** Latest selectable expiry day (`YYYY-MM-DD`): today plus the maximum lifetime. */
export function maxExpiryInputValue(now: Date = new Date()): string {
  const limit = new Date(now.getFullYear(), now.getMonth(), now.getDate() + API_KEY_MAX_LIFETIME_DAYS)
  return todayInputValue(limit)
}

/** `YYYY-MM-DD` that is `months` calendar months after `now` (clamped to the month end). */
export function addMonthsInputValue(months: number, now: Date = new Date()): string {
  const target = new Date(now.getFullYear(), now.getMonth() + months, 1)
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate()
  target.setDate(Math.min(now.getDate(), lastDay))
  return todayInputValue(target)
}

/** ISO instant for the end of the picked local day (never later than the maximum lifetime), or `undefined` without a date. */
export function resolveExpiresAt(
  choice: ExpiryChoice,
  customDate: string,
  now: Date = new Date(),
): string | undefined {
  const picked = choice === 'custom' ? customDate : addMonthsInputValue(Number(choice), now)
  if (!picked) return undefined
  const date = picked > maxExpiryInputValue(now) ? maxExpiryInputValue(now) : picked
  return new Date(`${date}T23:59:59`).toISOString()
}

/** Whole days until `expiresAt` (rounded up), or `null` when the key does not expire. */
export function daysUntilExpiry(expiresAt: string | null | undefined, now: Date = new Date()): number | null {
  if (!expiresAt) return null
  return Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / DAY_MS)
}

export type ExpiryWarning = { level: 'urgent' | 'soon'; days: number }

/** Warning for an ACTIVE, not yet replaced key that expires within 30 days (urgent within 7). */
export function expiryWarning(
  key: { status: string; expiresAt?: string | null; replacedByKeyId?: string | null },
  now: Date = new Date(),
): ExpiryWarning | null {
  if (key.status !== 'ACTIVE' || key.replacedByKeyId) return null
  const days = daysUntilExpiry(key.expiresAt, now)
  if (days === null || days > EXPIRY_WARNING_DAYS) return null
  return { level: days <= EXPIRY_URGENT_DAYS ? 'urgent' : 'soon', days: Math.max(days, 0) }
}
