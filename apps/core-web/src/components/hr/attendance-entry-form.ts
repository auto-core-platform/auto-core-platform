import { formatLocalDateInZone, formatTimeInZone, zonedWallClockToUtc } from '@/lib/format'

export type AttendanceEntryDraft = {
  type: string
  date: string
  time: string
  reason: string
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^(\d{2}):(\d{2})$/

/** Wall-clock date and time in the tenant time zone to an ISO instant, or null when either part is incomplete. */
export function toOccurredAt(timezone: string, date: string, time: string): string | null {
  const d = DATE_RE.exec(date)
  const t = TIME_RE.exec(time)
  if (!d || !t) return null
  const instant = zonedWallClockToUtc(timezone, Number(d[1]), Number(d[2]), Number(d[3]), Number(t[1]), Number(t[2]))
  return Number.isNaN(instant.getTime()) ? null : instant.toISOString()
}

/** ISO instant to the date and time inputs of the tenant time zone. */
export function toLocalParts(iso: string, timezone: string): { date: string; time: string } {
  return {
    date: formatLocalDateInZone(new Date(iso), timezone),
    time: formatTimeInZone(iso, timezone) ?? '',
  }
}

export function isDraftComplete(draft: AttendanceEntryDraft, withTime: boolean): boolean {
  if (!draft.reason.trim()) return false
  return !withTime || Boolean(draft.type && draft.date && draft.time)
}

/** Same tolerance as the API (HR_ATTENDANCE_OCCURRED_AT_IN_FUTURE): clock skew between client and server. */
const FUTURE_TOLERANCE_MS = 2 * 60 * 1000

/** True when the tenant wall-clock date and time lie beyond now plus the API tolerance. */
export function isOccurredAtInFuture(timezone: string, date: string, time: string, now: Date = new Date()): boolean {
  const iso = toOccurredAt(timezone, date, time)
  return iso !== null && new Date(iso).getTime() > now.getTime() + FUTURE_TOLERANCE_MS
}

/** Today's date in the tenant time zone, the latest day an entry can be dated. */
export function todayInZone(timezone: string, now: Date = new Date()): string {
  return formatLocalDateInZone(now, timezone)
}
