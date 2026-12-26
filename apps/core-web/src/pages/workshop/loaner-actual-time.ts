import { formatIsoDateTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { whoHadInstant } from './loaner-who-had'

/** A time further back than this needs a reason (mirrors the API). */
const REASON_THRESHOLD_MS = 15 * 60_000

export const LOANER_TIME_REASONS = ['KEY_BOX', 'FORGOTTEN', 'OTHER'] as const
export type LoanerTimeReason = (typeof LOANER_TIME_REASONS)[number]
export type LoanerTimeIssue = 'missing' | 'future' | 'beforeHandover'

/** `datetime-local` value in the time zone the app shows times in. */
export function toLoanerTimeInput(instant: string | number): string {
  return (formatIsoDateTimeInZone(instant, DEFAULT_TIME_ZONE) ?? '').slice(0, 16).replace(' ', 'T')
}

export function fromLoanerTimeInput(value: string): string | null {
  const [date, time] = value.split('T')
  return whoHadInstant(date ?? '', time ?? '')
}

/** Why an entered time cannot be saved; the same minute as the hand-over counts as after it. */
export function loanerTimeIssue(iso: string | null, now: number, notBefore?: string | null): LoanerTimeIssue | null {
  if (!iso) return 'missing'
  const time = new Date(iso).getTime()
  if (time > now) return 'future'
  if (notBefore && time < Math.floor(new Date(notBefore).getTime() / 60_000) * 60_000) return 'beforeHandover'
  return null
}

export function loanerTimeNeedsReason(iso: string, now: number): boolean {
  return now - new Date(iso).getTime() > REASON_THRESHOLD_MS
}
